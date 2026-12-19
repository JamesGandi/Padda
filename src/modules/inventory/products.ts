import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export type ProductInput = {
  sku: string;
  name: string;
  description?: string;
  unit?: string;
};

export type ListProductsInput = {
  search?: string;
  includeInactive?: boolean;
  take?: number;
  skip?: number;
};

export class ProductSkuUnavailableError extends Error {
  constructor() {
    super("A product with this SKU already exists in the organization.");
    this.name = "ProductSkuUnavailableError";
  }
}

function normalizeProduct(input: ProductInput) {
  const sku = input.sku.trim().toUpperCase();
  const name = input.name.trim();
  const unit = (input.unit ?? "pcs").trim();

  if (!sku || sku.length > 64) {
    throw new Error("SKU must contain between 1 and 64 characters.");
  }
  if (!name || name.length > 160) {
    throw new Error("Product name must contain between 1 and 160 characters.");
  }
  if (!unit || unit.length > 24) {
    throw new Error("Unit must contain between 1 and 24 characters.");
  }

  return {
    sku,
    name,
    description: input.description?.trim() || null,
    unit,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** Lists products using tenant-scoped filtering and bounded pagination. */
export async function listProducts(
  tenant: TenantContext,
  input: ListProductsInput = {},
) {
  assertPermission(tenant, PERMISSIONS.productsRead);

  const take = Math.min(Math.max(input.take ?? 50, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const search = input.search?.trim();

  return prisma.product.findMany({
    where: {
      organizationId: tenant.organizationId,
      ...(input.includeInactive ? {} : { isActive: true }),
      ...(search
        ? {
            OR: [
              { sku: { contains: search, mode: "insensitive" } },
              { name: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ name: "asc" }, { sku: "asc" }],
    take,
    skip,
  });
}

/** Creates a product and its audit event atomically. */
export async function createProduct(
  tenant: TenantContext,
  input: ProductInput,
) {
  assertPermission(tenant, PERMISSIONS.productsManage);
  const data = normalizeProduct(input);

  try {
    return await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: { ...data, organizationId: tenant.organizationId },
      });

      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "inventory.product.created",
          entityType: "Product",
          entityId: product.id,
          metadata: { sku: product.sku },
        },
      });

      return product;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new ProductSkuUnavailableError();
    throw error;
  }
}

/** Updates only a product belonging to the active organization. */
export async function updateProduct(
  tenant: TenantContext,
  productId: string,
  input: ProductInput,
) {
  assertPermission(tenant, PERMISSIONS.productsManage);
  const data = normalizeProduct(input);

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findFirst({
        where: { id: productId, organizationId: tenant.organizationId },
        select: { id: true },
      });
      if (!existing) throw new Error("Product not found.");

      const product = await tx.product.update({
        where: { id: existing.id },
        data,
      });

      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "inventory.product.updated",
          entityType: "Product",
          entityId: product.id,
          metadata: { sku: product.sku },
        },
      });

      return product;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new ProductSkuUnavailableError();
    throw error;
  }
}

/** Archives rather than deletes a product, preserving ledger history. */
export async function archiveProduct(
  tenant: TenantContext,
  productId: string,
) {
  assertPermission(tenant, PERMISSIONS.productsManage);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.product.findFirst({
      where: { id: productId, organizationId: tenant.organizationId },
      select: { id: true, isActive: true },
    });
    if (!existing) throw new Error("Product not found.");
    if (!existing.isActive) return existing;

    const product = await tx.product.update({
      where: { id: existing.id },
      data: { isActive: false },
    });

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "inventory.product.archived",
        entityType: "Product",
        entityId: product.id,
        metadata: {},
      },
    });

    return product;
  });
}
