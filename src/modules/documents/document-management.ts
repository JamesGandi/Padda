import "server-only";

import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

/**
 * Lists only metadata belonging to the active organization. Storage keys are
 * deliberately omitted: they are internal identifiers, never download URLs.
 */
export async function listOrganizationDocuments(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.documentsRead);

  return prisma.document.findMany({
    where: {
      organizationId: tenant.organizationId,
      status: { not: "DELETED" },
    },
    select: {
      id: true,
      originalName: true,
      mediaType: true,
      sizeBytes: true,
      status: true,
      createdAt: true,
      uploadedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}
