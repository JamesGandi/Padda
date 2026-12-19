import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listOrganizationMembers } from "./members";
import type { TenantContext } from "@/lib/tenant";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization member directory integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("lists only active-organization memberships and enforces members.read", async () => {
    const suffix = randomUUID();
    const [firstUser, secondUser, outsider] = await Promise.all([
      prisma.user.create({ data: { email: `member-a-${suffix}@example.invalid`, name: "Member A" } }),
      prisma.user.create({ data: { email: `member-b-${suffix}@example.invalid`, name: "Member B" } }),
      prisma.user.create({ data: { email: `outsider-${suffix}@example.invalid`, name: "Outsider" } }),
    ]);
    userIds.push(firstUser.id, secondUser.id, outsider.id);

    const organization = await prisma.organization.create({
      data: { name: "Member directory test", slug: `members-${suffix}` },
    });
    const otherOrganization = await prisma.organization.create({
      data: { name: "Other member directory test", slug: `other-members-${suffix}` },
    });
    organizationIds.push(organization.id, otherOrganization.id);

    await prisma.membership.createMany({
      data: [
        { organizationId: organization.id, userId: firstUser.id, status: "ACTIVE", joinedAt: new Date() },
        { organizationId: organization.id, userId: secondUser.id, status: "INVITED" },
        { organizationId: otherOrganization.id, userId: outsider.id, status: "ACTIVE", joinedAt: new Date() },
      ],
    });

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: firstUser.id,
      membershipId: "test-membership",
      permissions: new Set([PERMISSIONS.membersRead]),
    };

    const members = await listOrganizationMembers(tenant);
    expect(members).toHaveLength(2);
    expect(members.map((member) => member.user.email).sort()).toEqual([
      firstUser.email,
      secondUser.email,
    ]);
    expect(members.some((member) => member.user.id === outsider.id)).toBe(false);

    await expect(listOrganizationMembers({
      ...tenant,
      permissions: new Set(),
    })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
});
