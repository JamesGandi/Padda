import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export class MemberRemovalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemberRemovalError";
  }
}

/** Removes an organization membership without deleting the person's Padda identity or other memberships. */
export async function removeOrganizationMember(tenant: TenantContext, input: { membershipId: string }) {
  assertPermission(tenant, PERMISSIONS.membersManage);
  const membershipId = input.membershipId.trim();
  if (!membershipId) throw new MemberRemovalError("Choose a valid organization membership.");

  return prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId },
      select: { id: true, userId: true, status: true, roles: { select: { role: { select: { name: true, isSystem: true } } } } },
    });
    if (!membership) throw new MemberRemovalError("That membership was not found in this organization.");
    if (membership.userId === tenant.userId) throw new MemberRemovalError("You cannot remove your own membership. Transfer ownership or ask another administrator.");

    const isOwner = membership.roles.some(({ role }) => role.isSystem && role.name === "Owner");
    if (isOwner && membership.status === "ACTIVE") {
      const activeOwners = await tx.membership.count({
        where: { organizationId: tenant.organizationId, status: "ACTIVE", roles: { some: { role: { isSystem: true, name: "Owner" } } } },
      });
      if (activeOwners <= 1) throw new MemberRemovalError("The organization's final active Owner cannot be removed.");
    }

    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "organization.member.removed", entityType: "Membership", entityId: membership.id, metadata: { removedUserId: membership.userId, previousStatus: membership.status } },
    });
    await tx.membership.delete({ where: { id: membership.id } });
    return { membershipId: membership.id, removedUserId: membership.userId };
  }, { isolationLevel: "Serializable" });
}