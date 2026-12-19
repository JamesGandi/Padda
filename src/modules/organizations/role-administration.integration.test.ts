import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { replaceOrganizationMemberRoles, RoleAdministrationError } from "./role-administration";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization role administration integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("protects the final Owner, prevents self-lockout, and audits role replacement", async () => {
    const suffix = randomUUID();
    const [owner, manager, staff] = await Promise.all([
      prisma.user.create({ data: { email: `owner-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `manager-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `staff-${suffix}@example.invalid` } }),
    ]);
    userIds.push(owner.id, manager.id, staff.id);

    const organization = await prisma.organization.create({
      data: { name: "Role administration test", slug: `role-admin-${suffix}` },
    });
    organizationIds.push(organization.id);

    await prisma.permission.createMany({
      data: [PERMISSIONS.rolesManage, PERMISSIONS.membersManage, PERMISSIONS.stockRead]
        .map((key) => ({ key, description: key })),
      skipDuplicates: true,
    });
    const permissions = await prisma.permission.findMany({
      where: { key: { in: [PERMISSIONS.rolesManage, PERMISSIONS.membersManage] } },
      select: { id: true, key: true },
    });
    const [ownerRole, managerRole, staffRole] = await Promise.all([
      prisma.role.create({ data: { organizationId: organization.id, name: "Owner", isSystem: true } }),
      prisma.role.create({ data: { organizationId: organization.id, name: "Manager" } }),
      prisma.role.create({ data: { organizationId: organization.id, name: "Staff" } }),
    ]);
    await prisma.rolePermission.createMany({
      data: permissions.map((permission) => ({ roleId: managerRole.id, permissionId: permission.id })),
    });

    const [ownerMembership, managerMembership, staffMembership] = await Promise.all([
      prisma.membership.create({ data: { organizationId: organization.id, userId: owner.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: manager.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: staff.id, status: "ACTIVE", joinedAt: new Date() } }),
    ]);
    await prisma.membershipRole.createMany({
      data: [
        { organizationId: organization.id, membershipId: ownerMembership.id, roleId: ownerRole.id },
        { organizationId: organization.id, membershipId: managerMembership.id, roleId: managerRole.id },
        { organizationId: organization.id, membershipId: staffMembership.id, roleId: staffRole.id },
      ],
    });

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: manager.id,
      membershipId: managerMembership.id,
      permissions: new Set([PERMISSIONS.rolesManage]),
    };

    await expect(replaceOrganizationMemberRoles(tenant, {
      membershipId: ownerMembership.id,
      roleIds: [],
    })).rejects.toThrow("final active Owner");

    await expect(replaceOrganizationMemberRoles(tenant, {
      membershipId: managerMembership.id,
      roleIds: [staffRole.id],
    })).rejects.toBeInstanceOf(RoleAdministrationError);

    await expect(replaceOrganizationMemberRoles(tenant, {
      membershipId: staffMembership.id,
      roleIds: [ownerRole.id],
    })).rejects.toThrow("System roles");

    const changed = await replaceOrganizationMemberRoles(tenant, {
      membershipId: staffMembership.id,
      roleIds: [managerRole.id],
    });
    expect(changed.roleIds).toEqual([managerRole.id]);

    const events = await prisma.auditEvent.findMany({
      where: { organizationId: organization.id, entityId: staffMembership.id },
      select: { action: true, metadata: true },
    });
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe("organization.member.roles_replaced");
  });
});
