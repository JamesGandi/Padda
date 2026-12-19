import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export class RoleAdministrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoleAdministrationError";
  }
}

/**
 * Replaces a member's role set inside the caller's verified organization.
 * System roles cannot be newly assigned, and an active final Owner cannot
 * lose the Owner role. Self-edits must preserve administrative access.
 */
export async function replaceOrganizationMemberRoles(
  tenant: TenantContext,
  input: { membershipId: string; roleIds: string[] },
) {
  assertPermission(tenant, PERMISSIONS.rolesManage);

  const membershipId = input.membershipId.trim();
  const roleIds = [...new Set(input.roleIds.map((id) => id.trim()).filter(Boolean))];
  if (!membershipId) throw new RoleAdministrationError("Choose a valid organization membership.");
  if (roleIds.length !== input.roleIds.length || roleIds.length > 50) {
    throw new RoleAdministrationError("Choose a valid, non-duplicated set of roles.");
  }

  return prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId },
      select: {
        id: true,
        userId: true,
        status: true,
        roles: { select: { roleId: true, role: { select: { id: true, name: true, isSystem: true } } } },
      },
    });
    if (!membership) throw new RoleAdministrationError("That membership was not found in this organization.");
    if (membership.status === "INVITED") {
      throw new RoleAdministrationError("Pending members receive their role through invitation acceptance.");
    }

    const selectedRoles = await tx.role.findMany({
      where: { organizationId: tenant.organizationId, id: { in: roleIds } },
      select: {
        id: true,
        name: true,
        isSystem: true,
        permissions: { select: { permission: { select: { key: true } } } },
      },
    });
    if (selectedRoles.length !== roleIds.length) {
      throw new RoleAdministrationError("One or more selected roles do not belong to this organization.");
    }

    const currentOwnerRole = membership.roles.find(({ role }) => role.isSystem && role.name === "Owner");
    const retainsOwnerRole = selectedRoles.some((role) => role.isSystem && role.name === "Owner");
    if (selectedRoles.some((role) =>
      role.isSystem &&
      (role.name !== "Owner" || !membership.roles.some(({ role: current }) => current.id === role.id))
    )) {
      throw new RoleAdministrationError("System roles cannot be assigned through member administration.");
    }
    if (currentOwnerRole && !retainsOwnerRole && membership.status === "ACTIVE") {
      const activeOwners = await tx.membership.count({
        where: {
          organizationId: tenant.organizationId,
          status: "ACTIVE",
          roles: { some: { role: { isSystem: true, name: "Owner" } } },
        },
      });
      if (activeOwners <= 1) {
        throw new RoleAdministrationError("The organization's final active Owner cannot lose the Owner role.");
      }
    }

    if (membership.userId === tenant.userId) {
      const granted = new Set(selectedRoles.flatMap((role) => role.permissions.map(({ permission }) => permission.key)));
      if (!granted.has(PERMISSIONS.rolesManage) || !granted.has(PERMISSIONS.membersManage)) {
        throw new RoleAdministrationError("You cannot remove your own role-management or member-management access.");
      }
    }

    const currentIds = membership.roles.map(({ roleId }) => roleId).sort();
    const nextIds = roleIds.slice().sort();
    if (currentIds.length === nextIds.length && currentIds.every((id, index) => id === nextIds[index])) {
      return { membershipId: membership.id, roleIds: nextIds };
    }

    await tx.membershipRole.deleteMany({
      where: { organizationId: tenant.organizationId, membershipId: membership.id },
    });
    if (roleIds.length) {
      await tx.membershipRole.createMany({
        data: roleIds.map((roleId) => ({
          organizationId: tenant.organizationId,
          membershipId: membership.id,
          roleId,
        })),
      });
    }
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "organization.member.roles_replaced",
        entityType: "Membership",
        entityId: membership.id,
        metadata: { previousRoleIds: currentIds, newRoleIds: nextIds },
      },
    });

    return { membershipId: membership.id, roleIds: nextIds };
  }, { isolationLevel: "Serializable" });
}
