import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS, PERMISSION_DEFINITIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export class RolePermissionAdministrationError extends Error {
  constructor(message: string) { super(message); this.name = "RolePermissionAdministrationError"; }
}

/** Replaces grants for a tenant-owned custom role; system roles are immutable. */
export async function replaceOrganizationRolePermissions(tenant: TenantContext, input: { roleId: string; permissionKeys: string[] }) {
  assertPermission(tenant, PERMISSIONS.rolesManage);
  const roleId = input.roleId.trim();
  const keys = [...new Set(input.permissionKeys.map((key) => key.trim()).filter(Boolean))];
  const allowed = new Set(PERMISSION_DEFINITIONS.map(({ key }) => key));
  if (!roleId || keys.length !== input.permissionKeys.length || keys.length > PERMISSION_DEFINITIONS.length || keys.some((key) => !allowed.has(key as (typeof PERMISSION_DEFINITIONS)[number]["key"]))) {
    throw new RolePermissionAdministrationError("Choose a valid, non-duplicated set of permissions.");
  }
  return prisma.$transaction(async (tx) => {
    const role = await tx.role.findFirst({
      where: { id: roleId, organizationId: tenant.organizationId },
      select: { id: true, name: true, isSystem: true, permissions: { select: { permission: { select: { key: true } } } } },
    });
    if (!role) throw new RolePermissionAdministrationError("That role was not found in this organization.");
    if (role.isSystem) throw new RolePermissionAdministrationError("System roles cannot be edited.");
    const actorMembership = await tx.membership.findFirst({
      where: { id: tenant.membershipId, organizationId: tenant.organizationId, userId: tenant.userId, status: "ACTIVE" },
      select: { roles: { select: { roleId: true, role: { select: { permissions: { select: { permission: { select: { key: true } } } } } } } } },
    });
    if (!actorMembership) throw new RolePermissionAdministrationError("Your active organization membership could not be verified.");
    const actorUsesRole = actorMembership.roles.some(({ roleId: assignedRoleId }) => assignedRoleId === role.id);
    if (actorUsesRole) {
      const retained = new Set(actorMembership.roles.filter(({ roleId: assignedRoleId }) => assignedRoleId !== role.id).flatMap(({ role: assigned }) => assigned.permissions.map(({ permission }) => permission.key)));
      for (const key of keys) retained.add(key);
      if (!retained.has(PERMISSIONS.rolesManage)) throw new RolePermissionAdministrationError("You cannot remove your own role-management access.");
    }
    const permissions = await tx.permission.findMany({ where: { key: { in: keys } }, select: { id: true, key: true } });
    if (permissions.length !== keys.length) throw new RolePermissionAdministrationError("One or more permissions are not available.");
    const previousKeys = role.permissions.map(({ permission }) => permission.key).sort();
    const nextKeys = keys.slice().sort();
    if (previousKeys.length === nextKeys.length && previousKeys.every((key, index) => key === nextKeys[index])) return { roleId: role.id, permissionKeys: nextKeys };
    await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
    if (permissions.length) await tx.rolePermission.createMany({ data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "organization.role.permissions_replaced", entityType: "Role", entityId: role.id, metadata: { previousPermissionKeys: previousKeys, newPermissionKeys: nextKeys } } });
    return { roleId: role.id, permissionKeys: nextKeys };
  }, { isolationLevel: "Serializable" });
}