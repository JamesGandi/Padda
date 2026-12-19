import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

/** Returns roles and their grants for the verified active organization only. */
export async function listOrganizationRoles(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.membersRead);

  return prisma.role.findMany({
    where: { organizationId: tenant.organizationId },
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    take: 100,
    select: {
      id: true,
      name: true,
      description: true,
      isSystem: true,
      createdAt: true,
      permissions: {
        orderBy: { permission: { key: "asc" } },
        select: {
          permission: { select: { key: true, description: true } },
        },
      },
      _count: {
        select: {
          memberships: { where: { membership: { status: "ACTIVE" } } },
          invitations: { where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } },
        },
      },
    },
  });
}
