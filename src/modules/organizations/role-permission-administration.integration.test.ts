import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { replaceOrganizationRolePermissions, RolePermissionAdministrationError } from "./role-permission-administration";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization role permission administration integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("edits custom-role grants, prevents self-lockout, protects system roles and audits changes", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `role-perms-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Role permission test", slug: `role-perms-${suffix}` } });
    organizationIds.push(organization.id);
    await prisma.permission.createMany({ data: [PERMISSIONS.rolesManage, PERMISSIONS.stockRead].map((key) => ({ key, description: key })), skipDuplicates: true });
    const [manage, stock] = await prisma.permission.findMany({ where: { key: { in: [PERMISSIONS.rolesManage, PERMISSIONS.stockRead] } }, select: { id: true, key: true } }).then((rows) => [rows.find((row) => row.key === PERMISSIONS.rolesManage)!, rows.find((row) => row.key === PERMISSIONS.stockRead)!]);
    const [ownerRole, managerRole] = await Promise.all([
      prisma.role.create({ data: { organizationId: organization.id, name: "Owner", isSystem: true } }),
      prisma.role.create({ data: { organizationId: organization.id, name: "Manager" } }),
    ]);
    await prisma.rolePermission.create({ data: { roleId: managerRole.id, permissionId: manage.id } });
    const membership = await prisma.membership.create({ data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() } });
    await prisma.membershipRole.create({ data: { organizationId: organization.id, membershipId: membership.id, roleId: managerRole.id } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: membership.id, permissions: new Set([PERMISSIONS.rolesManage]) };
    await expect(replaceOrganizationRolePermissions(tenant, { roleId: managerRole.id, permissionKeys: [] })).rejects.toBeInstanceOf(RolePermissionAdministrationError);
    await expect(replaceOrganizationRolePermissions(tenant, { roleId: ownerRole.id, permissionKeys: [PERMISSIONS.rolesManage] })).rejects.toThrow("System roles");
    const updated = await replaceOrganizationRolePermissions(tenant, { roleId: managerRole.id, permissionKeys: [PERMISSIONS.rolesManage, PERMISSIONS.stockRead] });
    expect(updated.permissionKeys).toEqual([PERMISSIONS.rolesManage, PERMISSIONS.stockRead].sort());
    expect(await prisma.rolePermission.count({ where: { roleId: managerRole.id, permissionId: stock.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "organization.role.permissions_replaced", entityId: managerRole.id } })).toBe(1);
  });
});