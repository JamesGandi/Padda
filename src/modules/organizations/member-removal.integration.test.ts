import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { removeOrganizationMember } from "./member-removal";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization member removal integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("removes only the selected membership, preserves the identity, and audits the action", async () => {
    const suffix = randomUUID();
    const [owner, manager, staff] = await Promise.all([
      prisma.user.create({ data: { email: `owner-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `manager-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `staff-${suffix}@example.invalid` } }),
    ]);
    userIds.push(owner.id, manager.id, staff.id);
    const organization = await prisma.organization.create({ data: { name: "Member removal test", slug: `member-removal-${suffix}` } });
    organizationIds.push(organization.id);
    const [ownerRole, managerRole, staffRole] = await Promise.all([
      prisma.role.create({ data: { organizationId: organization.id, name: "Owner", isSystem: true } }),
      prisma.role.create({ data: { organizationId: organization.id, name: "Manager" } }),
      prisma.role.create({ data: { organizationId: organization.id, name: "Staff" } }),
    ]);
    const [ownerMembership, managerMembership, staffMembership] = await Promise.all([
      prisma.membership.create({ data: { organizationId: organization.id, userId: owner.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: manager.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: staff.id, status: "ACTIVE", joinedAt: new Date() } }),
    ]);
    await prisma.membershipRole.createMany({ data: [
      { organizationId: organization.id, membershipId: ownerMembership.id, roleId: ownerRole.id },
      { organizationId: organization.id, membershipId: managerMembership.id, roleId: managerRole.id },
      { organizationId: organization.id, membershipId: staffMembership.id, roleId: staffRole.id },
    ] });
    const tenant: TenantContext = {
      organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug,
      userId: manager.id, membershipId: managerMembership.id, permissions: new Set([PERMISSIONS.membersManage]),
    };
    await expect(removeOrganizationMember(tenant, { membershipId: managerMembership.id })).rejects.toThrow("own membership");
    await expect(removeOrganizationMember(tenant, { membershipId: ownerMembership.id })).rejects.toThrow("final active Owner");
    const removed = await removeOrganizationMember(tenant, { membershipId: staffMembership.id });
    expect(removed.removedUserId).toBe(staff.id);
    await expect(prisma.membership.findUnique({ where: { id: staffMembership.id } })).resolves.toBeNull();
    await expect(prisma.user.findUnique({ where: { id: staff.id } })).resolves.not.toBeNull();
    const event = await prisma.auditEvent.findFirst({ where: { organizationId: organization.id, entityId: staffMembership.id } });
    expect(event?.action).toBe("organization.member.removed");
  });
});
