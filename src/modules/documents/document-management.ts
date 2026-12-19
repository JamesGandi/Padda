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
    where: { organizationId: tenant.organizationId, status: { not: "DELETED" } },
    select: {
      id: true, originalName: true, mediaType: true, sizeBytes: true,
      status: true, createdAt: true,
      uploadedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

/** Archive is a metadata tombstone; physical object cleanup is handled separately. */
export async function archiveOrganizationDocument(tenant: TenantContext, documentId: string) {
  assertPermission(tenant, PERMISSIONS.documentsManage);
  const id = documentId.trim();
  if (!id) throw new Error("A document ID is required.");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.document.findFirst({
      where: { id, organizationId: tenant.organizationId, status: { not: "DELETED" } },
      select: { id: true, status: true, originalName: true },
    });
    if (!existing) throw new Error("Document not found.");
    const document = await tx.document.update({
      where: { id: existing.id },
      data: { status: "DELETED" },
      select: { id: true, status: true },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "document.archived",
        entityType: "Document",
        entityId: existing.id,
        metadata: { originalName: existing.originalName },
      },
    });
    return document;
  });
}
