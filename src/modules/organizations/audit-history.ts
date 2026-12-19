import "server-only";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

/** Returns a bounded, tenant-scoped audit history for authorized organization members. */
export async function listOrganizationAuditEvents(tenant: TenantContext, limit = 100) {
  assertPermission(tenant, PERMISSIONS.auditRead);
  const take = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 100;
  return prisma.auditEvent.findMany({
    where: { organizationId: tenant.organizationId },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take,
    select: {
      id: true, action: true, entityType: true, entityId: true, metadata: true, occurredAt: true,
      actor: { select: { id: true, name: true, email: true } },
    },
  });
}
