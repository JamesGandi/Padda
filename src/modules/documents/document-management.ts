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

/**
 * Strict metadata validation shared by upload adapters before bytes are stored.
 * This is not a malware scanner; untrusted uploads must remain quarantined until
 * a separately configured scanner has accepted them.
 */
export function validateDocumentMetadata(input: {
  originalName: string;
  mediaType: string;
  sizeBytes: number;
}) {
  const originalName = input.originalName.trim();
  const mediaType = input.mediaType.trim().toLowerCase();
  const sizeBytes = input.sizeBytes;
  const allowedTypes = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]);
  if (!originalName || originalName.length > 255 || /[\\/\\0-\\x1f]/.test(originalName)) {
    throw new Error("The document filename is invalid.");
  }
  if (!allowedTypes.has(mediaType)) throw new Error("This document type is not allowed.");
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 25 * 1024 * 1024) {
    throw new Error("Documents must be between 1 byte and 25 MB.");
  }
  return { originalName, mediaType, sizeBytes };
}
