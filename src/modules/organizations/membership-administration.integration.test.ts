import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { MembershipAdministrationError, setOrganizationMembershipStatus } from "./membership-administration";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization membership administration integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("protects the final Owner and audits member suspension and reactivation", async () => {
    const suffix = randomUUID();
    const owner = await prisma.user.create({ data: { email: "owner-" + suffix + "@example.invalid", name: "Owner" } });
    const staff = await prisma.user.create({ data: { email: "staff-" + suffix + "@example.invalid", name: "Staff" } });
    userIds.push(owner.id, staff.id);

    const organization = await prisma.organization.create({
      data: { name: "Membership administration test", slug: "membership-admin-" + suffix },
    });
    organizationIds.push(organization.id);

    const ownerRole = await prisma.role.create({
      data: { organizationId: organization.id, name: "Owner", isSystem: true },
    });
    const staffRole = await prisma.role.create({
      data: { organizationId: organization.id, name: "Staff" },
    });

    const ownerMembership = await prisma.membership.create({
      data: { organizationId: organization.id, userId: owner.id, status: "ACTIVE", joinedAt: new Date() },
    });
    const staffMembership = await prisma.membership.create({
      data: { organizationId: organization.id, userId: staff.id, status: "ACTIVE", joinedAt: new Date() },
    });
    await prisma.membershipRole.createMany({
      data: [
        { organizationId: organization.id, membershipId: ownerMembership.id, roleId: ownerRole.id },
        { organizationId: organization.id, membershipId: staffMembership.id, roleId: staffRole.id },
      ],
    });

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: owner.id,
      membershipId: ownerMembership.id,
      permissions: new Set([PERMISSIONS.membersManage]),
    };

    await expect(setOrganizationMembershipStatus(tenant, {
      membershipId: ownerMembership.id,
      status: "SUSPENDED",
    })).rejects.toBeInstanceOf(MembershipAdministrationError);

    const suspended = await setOrganizationMembershipStatus(tenant, {
      membershipId: staffMembership.id,
      status: "SUSPENDED",
    });
    expect(suspended.status).toBe("SUSPENDED");

    const reactivated = await setOrganizationMembershipStatus(tenant, {
      membershipId: staffMembership.id,
      status: "ACTIVE",
    });
    expect(reactivated.status).toBe("ACTIVE");

    const events = await prisma.auditEvent.findMany({
      where: { organizationId: organization.id, entityId: staffMembership.id },
      select: { action: true },
      orderBy: { occurredAt: "asc" },
    });
    expect(events.map((event) => event.action)).toEqual([
      "organization.member.suspended",
      "organization.member.reactivated",
    ]);
  });
});
