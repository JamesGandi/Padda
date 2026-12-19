import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

/** Returns only members belonging to the verified active organization. */
export async function listOrganizationMembers(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.membersRead);

  return prisma.membership.findMany({
    where: { organizationId: tenant.organizationId },
    orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    take: 200,
    select: {
      id: true,
      status: true,
      joinedAt: true,
      createdAt: true,
      user: { select: { id: true, name: true, email: true, imageUrl: true } },
      roles: {
        select: { role: { select: { id: true, name: true } } },
        orderBy: { role: { name: "asc" } },
      },
    },
  });
}
