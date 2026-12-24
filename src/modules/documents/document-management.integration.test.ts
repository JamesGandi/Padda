import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { archiveOrganizationDocument, listOrganizationDocuments } from "./document-management";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization document register", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("lists only active-tenant metadata and never returns storage keys", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `documents-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Document tenant", slug: `documents-${suffix}` } });
    organizationIds.push(organization.id);
    await prisma.document.create({
      data: {
        organizationId: organization.id,
        uploadedByUserId: user.id,
        storageKey: `private/${suffix}/opaque-object`,
        originalName: "contract.pdf",
        mediaType: "application/pdf",
        sizeBytes: 2048,
        status: "AVAILABLE",
      },
    });
    const otherOrganization = await prisma.organization.create({
      data: { name: "Other document tenant", slug: `documents-other-${suffix}` },
    });
    organizationIds.push(otherOrganization.id);
    const foreignDocument = await prisma.document.create({
      data: {
        organizationId: otherOrganization.id,
        uploadedByUserId: user.id,
        storageKey: `private/${suffix}/foreign-object`,
        originalName: "foreign-contract.pdf",
        mediaType: "application/pdf",
        sizeBytes: 1024,
        status: "AVAILABLE",
      },
    });

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "documents-test",
      permissions: new Set([PERMISSIONS.documentsRead]),
    };
    const documents = await listOrganizationDocuments(tenant);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ originalName: "contract.pdf", mediaType: "application/pdf", sizeBytes: 2048 });
    expect(documents[0]).not.toHaveProperty("storageKey");
    await expect(archiveOrganizationDocument(tenant, foreignDocument.id)).rejects.toThrow("Document not found.");
    await expect(prisma.document.findUniqueOrThrow({ where: { id: foreignDocument.id } }))
      .resolves.toMatchObject({ organizationId: otherOrganization.id, status: "AVAILABLE" });
  });

  it("rejects members without document read permission", async () => {
    const tenant: TenantContext = {
      organizationId: "not-authorized",
      organizationName: "No access",
      organizationSlug: "no-access",
      userId: "no-user",
      membershipId: "no-membership",
      permissions: new Set(),
    };
    await expect(listOrganizationDocuments(tenant)).rejects.toThrow("Missing required permission");
  });
});
