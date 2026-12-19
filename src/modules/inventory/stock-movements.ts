import { Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

const inboundTypes = new Set<StockMovementType>([
  StockMovementType.RECEIPT,
  StockMovementType.ADJUSTMENT_IN,
  StockMovementType.TRANSFER_IN,
]);

const outboundTypes = new Set<StockMovementType>([
  StockMovementType.ISSUE,
  StockMovementType.ADJUSTMENT_OUT,
  StockMovementType.TRANSFER_OUT,
]);

export type CreateStockMovementInput = {
  productId: string;
  warehouseId: string;
  type: StockMovementType;
  quantity: string;
  unitCost?: string;
  reference?: string;
  note?: string;
  occurredAt?: Date;
};

/**
 * Appends a stock ledger event and its audit record atomically.
 * The caller must supply TenantContext obtained from verified server auth.
 * Quantity is always positive; movement type determines its ledger sign.
 */
export async function createStockMovement(
  tenant: TenantContext,
  input: CreateStockMovementInput,
) {
  if (!inboundTypes.has(input.type) && !outboundTypes.has(input.type)) {
    throw new Error("Unsupported stock movement type.");
  }

  if (input.type === StockMovementType.RECEIPT) {
    assertPermission(tenant, PERMISSIONS.stockReceive);
  } else if (input.type === StockMovementType.ISSUE) {
    assertPermission(tenant, PERMISSIONS.stockIssue);
  } else {
    assertPermission(tenant, PERMISSIONS.stockAdjust);
  }

  const quantity = new Prisma.Decimal(input.quantity);
  if (!quantity.isFinite() || quantity.lte(0)) {
    throw new Error("Quantity must be a positive decimal.");
  }

  const unitCost = input.unitCost === undefined
    ? undefined
    : new Prisma.Decimal(input.unitCost);

  if (unitCost !== undefined && (!unitCost.isFinite() || unitCost.lt(0))) {
    throw new Error("Unit cost must be a non-negative decimal.");
  }

  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({
      where: {
        id: input.productId,
        organizationId: tenant.organizationId,
        isActive: true,
      },
      select: { id: true },
    });

    const warehouse = await tx.warehouse.findFirst({
      where: {
        id: input.warehouseId,
        organizationId: tenant.organizationId,
        isActive: true,
      },
      select: { id: true },
    });

    if (!product || !warehouse) {
      throw new Error("Product or warehouse was not found in this organization.");
    }

    const movement = await tx.stockMovement.create({
      data: {
        organizationId: tenant.organizationId,
        productId: product.id,
        warehouseId: warehouse.id,
        type: input.type,
        quantity,
        unitCost,
        reference: input.reference,
        note: input.note,
        occurredAt: input.occurredAt,
      },
    });

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "inventory.stock_movement.created",
        entityType: "StockMovement",
        entityId: movement.id,
        metadata: {
          movementType: input.type,
          quantity: quantity.toString(),
          productId: product.id,
          warehouseId: warehouse.id,
        },
      },
    });

    return movement;
  });
}

export function signedQuantity(
  type: StockMovementType,
  quantity: Prisma.Decimal,
): Prisma.Decimal {
  if (inboundTypes.has(type)) return quantity;
  if (outboundTypes.has(type)) return quantity.negated();
  throw new Error("Unsupported stock movement type.");
}

export type ListStockMovementsInput = {
  productId?: string;
  warehouseId?: string;
  type?: StockMovementType;
  from?: Date;
  to?: Date;
  take?: number;
  skip?: number;
};

/** Returns a bounded, tenant-scoped movement history, newest first. */
export async function listStockMovements(
  tenant: TenantContext,
  input: ListStockMovementsInput = {},
) {
  assertPermission(tenant, PERMISSIONS.stockRead);
  if (input.from && input.to && input.from > input.to) {
    throw new Error("The start date must not be later than the end date.");
  }

  const take = Math.min(Math.max(input.take ?? 50, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);

  return prisma.stockMovement.findMany({
    where: {
      organizationId: tenant.organizationId,
      ...(input.productId ? { productId: input.productId } : {}),
      ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.from || input.to
        ? {
            occurredAt: {
              ...(input.from ? { gte: input.from } : {}),
              ...(input.to ? { lte: input.to } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    take,
    skip,
    include: {
      product: { select: { id: true, sku: true, name: true, unit: true } },
      warehouse: { select: { id: true, code: true, name: true } },
    },
  });
}
