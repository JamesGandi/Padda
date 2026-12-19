import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export class MembershipAdministrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MembershipAdministrationError";
  }
}

/**
 * Changes a member's active/suspended state within the caller's verified
 * organization. Protects the acting account and the final active Owner.
 */
export async function setOrganizationMembershipStatus(
  tenant: TenantContext,
  input: { membershipId: string; status: "ACTIVE" | "SUSPENDED" },
) {
  assertPermission(tenant, PERMISSIONS.membersManage);
  if (!input.membershipId.trim()) {
    throw new MembershipAdministrationError("Choose a valid organization membership.");
  }

  return prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findFirst({
      where: {
        id: input.membershipId,
        organizationId: tenant.organizationId,
      },
      select: {
        id: true,
        userId: true,
        status: true,
        roles: { select: { role: { select: { name: true, isSystem: true } } } },
      },
    });
    if (!membership) {
      throw new MembershipAdministrationError("That membership was not found in this organization.");
    }
    if (membership.userId === tenant.userId && input.status === "SUSPENDED") {
      throw new MembershipAdministrationError("You cannot suspend your own active account.");
    }
    if (membership.status === input.status) return membership;
    if (membership.status !== "ACTIVE" && membership.status !== "SUSPENDED") {
      throw new MembershipAdministrationError("Pending memberships must be accepted through the invitation flow.");
    }

    const isOwner = membership.roles.some(({ role }) => role.isSystem && role.name === "Owner");
    if (isOwner && input.status === "SUSPENDED") {
      const activeOwners = await tx.membership.count({
        where: {
          organizationId: tenant.organizationId,
          status: "ACTIVE",
          roles: { some: { role: { isSystem: true, name: "Owner" } } },
        },
      });
      if (activeOwners <= 1) {
        throw new MembershipAdministrationError("The organization's final active Owner cannot be suspended.");
      }
    }

    const changed = await tx.membership.updateMany({
      where: {
        id: membership.id,
        organizationId: tenant.organizationId,
        status: membership.status,
      },
      data: {
        status: input.status,
        ...(input.status === "ACTIVE" ? { joinedAt: new Date() } : {}),
      },
    });
    if (changed.count !== 1) {
      throw new MembershipAdministrationError("The membership changed while you were updating it. Refresh and try again.");
    }

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: input.status === "SUSPENDED" ? "organization.member.suspended" : "organization.member.reactivated",
        entityType: "Membership",
        entityId: membership.id,
        metadata: { previousStatus: membership.status, newStatus: input.status },
      },
    });

    return { ...membership, status: input.status };
  }, { isolationLevel: "Serializable" });
}
