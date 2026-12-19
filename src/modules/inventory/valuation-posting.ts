import { randomUUID } from "node:crypto";
import { InventoryCostingMethod, Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { valueIssue, valueReceipt } from "./valuation-calculations";

export type PostValuedMovementInput = {
  productId: string;
  warehouseId: string;
  type: "RECEIPT" | "ISSUE";
  quantity: string;
  unitCost?: string;
  reference?: string;
  note?: string;
  occurredAt?: Date;
};

/**
 * Posts physical stock and its financial valuation in the same serializable
 * transaction. Only receipts and issues are supported here; transfers and
 * count adjustments require their own explicit cost-basis workflows.
 */
export async function postValuedStockMovement(
  tenant: TenantContext,
  input: PostValuedMovementInput,
) {
  if (input.type === StockMovementType.RECEIPT) {
    assertPermission(tenant, PERMISSIONS.stockReceive);
  } else {
    assertPermission(tenant, PERMISSIONS.stockIssue);
  }

  const quantity = new Prisma.Decimal(input.quantity);
  if (!quantity.isFinite() || quantity.lte(0)) {
    throw new Error("Quantity must be a positive decimal.");
  }
  if (input.type === StockMovementType.RECEIPT && input.unitCost === undefined) {
    throw new Error("A unit cost is required for a valued stock receipt.");
  }
  const unitCost = input.unitCost === undefined ? undefined : new Prisma.Decimal(input.unitCost);
  if (unitCost && (!unitCost.isFinite() || unitCost.lt(0))) {
    throw new Error("Unit cost must be a non-negative decimal.");
  }

  return prisma.$transaction(async (tx) => {
    const [product, warehouse, organization] = await Promise.all([
      tx.product.findFirst({
        where: { id: input.productId, organizationId: tenant.organizationId, isActive: true },
        select: { id: true, costingMethod: true },
      }),
      tx.warehouse.findFirst({
        where: { id: input.warehouseId, organizationId: tenant.organizationId, isActive: true },
        select: { id: true },
      }),
      tx.organization.findUnique({
        where: { id: tenant.organizationId },
        select: { currency: true, defaultCostingMethod: true },
      }),
    ]);
    if (!product || !warehouse || !organization) {
      throw new Error("Product, warehouse, or organization was not found.");
    }

    const method = product.costingMethod ?? organization.defaultCostingMethod;
    const occurredAt = input.occurredAt ?? new Date();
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
        occurredAt,
      },
    });

    let quantityDelta: Prisma.Decimal;
    let valueDelta: Prisma.Decimal;

    if (method === InventoryCostingMethod.FIFO) {
      const layers = await tx.inventoryCostLayer.findMany({
        where: {
          organizationId: tenant.organizationId,
          productId: product.id,
          warehouseId: warehouse.id,
          remainingQuantity: { gt: 0 },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, remainingQuantity: true, unitCost: true },
      });
      if (input.type === StockMovementType.RECEIPT) {
        const result = valueReceipt({
          method,
          layers,
          movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) },
          layerId: movement.id,
          quantity,
          unitCost: unitCost!,
        });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        await tx.inventoryCostLayer.create({
          data: {
            organizationId: tenant.organizationId,
            productId: product.id,
            warehouseId: warehouse.id,
            sourceMovementId: movement.id,
            originalQuantity: quantity,
            remainingQuantity: quantity,
            unitCost: unitCost!,
          },
        });
      } else {
        const result = valueIssue({
          method,
          layers,
          movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) },
          quantity,
        });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        for (const layer of result.fifoLayers) {
          const previous = layers.find((item) => item.id === layer.id);
          if (previous && !previous.remainingQuantity.equals(layer.remainingQuantity)) {
            await tx.inventoryCostLayer.update({
              where: { id: layer.id },
              data: { remainingQuantity: layer.remainingQuantity },
            });
          }
        }
        const entry = await tx.inventoryValuationEntry.create({
          data: {
            organizationId: tenant.organizationId,
            stockMovementId: movement.id,
            productId: product.id,
            warehouseId: warehouse.id,
            method,
            quantityDelta,
            valueDelta,
            currency: organization.currency,
            occurredAt,
          },
        });
        await tx.inventoryCostAllocation.createMany({
          data: result.allocations.map((allocation) => ({
            organizationId: tenant.organizationId,
            valuationEntryId: entry.id,
            costLayerId: allocation.layerId,
            quantity: allocation.quantity,
            unitCost: allocation.unitCost,
            value: allocation.value,
          })),
        });
        await tx.auditEvent.create({
          data: {
            organizationId: tenant.organizationId,
            actorUserId: tenant.userId,
            action: "inventory.valuation.posted",
            entityType: "InventoryValuationEntry",
            entityId: entry.id,
            metadata: { movementId: movement.id, method, quantityDelta: quantityDelta.toString(), valueDelta: valueDelta.toString() },
          },
        });
        return { movement, valuation: entry };
      }
    } else {
      const current = await tx.movingAverageBalance.findUnique({
        where: {
          organizationId_productId_warehouseId: {
            organizationId: tenant.organizationId,
            productId: product.id,
            warehouseId: warehouse.id,
          },
        },
      });
      const state = {
        quantity: current?.quantityOnHand ?? new Prisma.Decimal(0),
        inventoryValue: current?.inventoryValue ?? new Prisma.Decimal(0),
      };
      const result = input.type === StockMovementType.RECEIPT
        ? valueReceipt({ method, layers: [], movingAverage: state, layerId: movement.id, quantity, unitCost: unitCost! })
        : valueIssue({ method, layers: [], movingAverage: state, quantity });
      quantityDelta = result.quantityDelta;
      valueDelta = result.valueDelta;
      await tx.movingAverageBalance.upsert({
        where: {
          organizationId_productId_warehouseId: {
            organizationId: tenant.organizationId,
            productId: product.id,
            warehouseId: warehouse.id,
          },
        },
        create: {
          organizationId: tenant.organizationId,
          productId: product.id,
          warehouseId: warehouse.id,
          quantityOnHand: result.movingAverage.quantity,
          inventoryValue: result.movingAverage.inventoryValue,
          averageUnitCost: result.movingAverage.quantity.isZero()
            ? new Prisma.Decimal(0)
            : result.movingAverage.inventoryValue.div(result.movingAverage.quantity),
        },
        update: {
          quantityOnHand: result.movingAverage.quantity,
          inventoryValue: result.movingAverage.inventoryValue,
          averageUnitCost: result.movingAverage.quantity.isZero()
            ? new Prisma.Decimal(0)
            : result.movingAverage.inventoryValue.div(result.movingAverage.quantity),
        },
      });
    }

    const valuation = await tx.inventoryValuationEntry.create({
      data: {
        organizationId: tenant.organizationId,
        stockMovementId: movement.id,
        productId: product.id,
        warehouseId: warehouse.id,
        method,
        quantityDelta,
        valueDelta,
        currency: organization.currency,
        occurredAt,
      },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "inventory.valuation.posted",
        entityType: "InventoryValuationEntry",
        entityId: valuation.id,
        metadata: { movementId: movement.id, method, quantityDelta: quantityDelta.toString(), valueDelta: valueDelta.toString() },
      },
    });
    return { movement, valuation };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}


export type PostValuedTransferInput = {
  productId: string;
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  quantity: string;
  reference?: string;
  note?: string;
  occurredAt?: Date;
};

/** Moves stock and its carrying value between warehouses atomically. */
export async function postValuedStockTransfer(
  tenant: TenantContext,
  input: PostValuedTransferInput,
) {
  assertPermission(tenant, PERMISSIONS.stockAdjust);
  if (input.sourceWarehouseId === input.destinationWarehouseId) {
    throw new Error("Source and destination warehouses must be different.");
  }
  const quantity = new Prisma.Decimal(input.quantity);
  if (!quantity.isFinite() || quantity.lte(0)) {
    throw new Error("Quantity must be a positive decimal.");
  }

  return prisma.$transaction(async (tx) => {
    const [product, source, destination, organization] = await Promise.all([
      tx.product.findFirst({
        where: { id: input.productId, organizationId: tenant.organizationId, isActive: true },
        select: { id: true, costingMethod: true },
      }),
      tx.warehouse.findFirst({
        where: { id: input.sourceWarehouseId, organizationId: tenant.organizationId, isActive: true },
        select: { id: true },
      }),
      tx.warehouse.findFirst({
        where: { id: input.destinationWarehouseId, organizationId: tenant.organizationId, isActive: true },
        select: { id: true },
      }),
      tx.organization.findUnique({
        where: { id: tenant.organizationId },
        select: { currency: true, defaultCostingMethod: true },
      }),
    ]);
    if (!product || !source || !destination || !organization) {
      throw new Error("Product, warehouse, or organization was not found.");
    }
    const method = product.costingMethod ?? organization.defaultCostingMethod;
    const occurredAt = input.occurredAt ?? new Date();
    const reference = input.reference?.trim() || `TRF-${randomUUID()}`;
    const common = {
      organizationId: tenant.organizationId,
      productId: product.id,
      quantity,
      reference,
      note: input.note,
      occurredAt,
    };
    const outbound = await tx.stockMovement.create({
      data: { ...common, warehouseId: source.id, type: StockMovementType.TRANSFER_OUT },
    });
    const inbound = await tx.stockMovement.create({
      data: { ...common, warehouseId: destination.id, type: StockMovementType.TRANSFER_IN },
    });

    let transferValue: Prisma.Decimal;
    let fifoAllocations: Array<{ layerId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal; value: Prisma.Decimal }> = [];
    if (method === InventoryCostingMethod.FIFO) {
      const layers = await tx.inventoryCostLayer.findMany({
        where: {
          organizationId: tenant.organizationId,
          productId: product.id,
          warehouseId: source.id,
          remainingQuantity: { gt: 0 },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, remainingQuantity: true, unitCost: true },
      });
      const result = valueIssue({
        method,
        layers,
        movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) },
        quantity,
      });
      transferValue = result.valueDelta.abs();
      fifoAllocations = result.allocations;
      for (const layer of result.fifoLayers) {
        const previous = layers.find((item) => item.id === layer.id);
        if (previous && !previous.remainingQuantity.equals(layer.remainingQuantity)) {
          await tx.inventoryCostLayer.update({
            where: { id: layer.id },
            data: { remainingQuantity: layer.remainingQuantity },
          });
        }
      }
    } else {
      const sourceBalance = await tx.movingAverageBalance.findUnique({
        where: { organizationId_productId_warehouseId: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: source.id,
        } },
      });
      const sourceState = {
        quantity: sourceBalance?.quantityOnHand ?? new Prisma.Decimal(0),
        inventoryValue: sourceBalance?.inventoryValue ?? new Prisma.Decimal(0),
      };
      const issued = valueIssue({ method, layers: [], movingAverage: sourceState, quantity });
      transferValue = issued.valueDelta.abs();
      await tx.movingAverageBalance.upsert({
        where: { organizationId_productId_warehouseId: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: source.id,
        } },
        create: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: source.id,
          quantityOnHand: issued.movingAverage.quantity,
          inventoryValue: issued.movingAverage.inventoryValue,
          averageUnitCost: issued.movingAverage.quantity.isZero() ? new Prisma.Decimal(0) : issued.movingAverage.inventoryValue.div(issued.movingAverage.quantity),
        },
        update: {
          quantityOnHand: issued.movingAverage.quantity,
          inventoryValue: issued.movingAverage.inventoryValue,
          averageUnitCost: issued.movingAverage.quantity.isZero() ? new Prisma.Decimal(0) : issued.movingAverage.inventoryValue.div(issued.movingAverage.quantity),
        },
      });
      const destinationBalance = await tx.movingAverageBalance.findUnique({
        where: { organizationId_productId_warehouseId: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: destination.id,
        } },
      });
      const received = valueReceipt({
        method, layers: [],
        movingAverage: {
          quantity: destinationBalance?.quantityOnHand ?? new Prisma.Decimal(0),
          inventoryValue: destinationBalance?.inventoryValue ?? new Prisma.Decimal(0),
        },
        layerId: inbound.id,
        quantity,
        unitCost: transferValue.div(quantity),
      });
      await tx.movingAverageBalance.upsert({
        where: { organizationId_productId_warehouseId: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: destination.id,
        } },
        create: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: destination.id,
          quantityOnHand: received.movingAverage.quantity,
          inventoryValue: received.movingAverage.inventoryValue,
          averageUnitCost: received.movingAverage.averageUnitCost,
        },
        update: {
          quantityOnHand: received.movingAverage.quantity,
          inventoryValue: received.movingAverage.inventoryValue,
          averageUnitCost: received.movingAverage.averageUnitCost,
        },
      });
    }

    const outboundEntry = await tx.inventoryValuationEntry.create({
      data: {
        organizationId: tenant.organizationId, stockMovementId: outbound.id,
        productId: product.id, warehouseId: source.id, method,
        quantityDelta: quantity.negated(), valueDelta: transferValue.negated(),
        currency: organization.currency, occurredAt,
      },
    });
    const inboundEntry = await tx.inventoryValuationEntry.create({
      data: {
        organizationId: tenant.organizationId, stockMovementId: inbound.id,
        productId: product.id, warehouseId: destination.id, method,
        quantityDelta: quantity, valueDelta: transferValue,
        currency: organization.currency, occurredAt,
      },
    });

    if (method === InventoryCostingMethod.FIFO) {
      await tx.inventoryCostAllocation.createMany({
        data: fifoAllocations.map((allocation) => ({
          organizationId: tenant.organizationId, valuationEntryId: outboundEntry.id,
          costLayerId: allocation.layerId, quantity: allocation.quantity,
          unitCost: allocation.unitCost, value: allocation.value,
        })),
      });
      await tx.inventoryCostLayer.createMany({
        data: fifoAllocations.map((allocation) => ({
          organizationId: tenant.organizationId, productId: product.id,
          warehouseId: destination.id, sourceMovementId: inbound.id,
          sourceLayerId: allocation.layerId, originalQuantity: allocation.quantity,
          remainingQuantity: allocation.quantity, unitCost: allocation.unitCost,
        })),
      });
    }
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId, actorUserId: tenant.userId,
        action: "inventory.valuation.transferred", entityType: "InventoryValuationEntry",
        entityId: outboundEntry.id,
        metadata: {
          outboundMovementId: outbound.id, inboundMovementId: inbound.id,
          method, quantity: quantity.toString(), value: transferValue.toString(),
          destinationValuationId: inboundEntry.id,
        },
      },
    });
    return { outbound, inbound, outboundValuation: outboundEntry, inboundValuation: inboundEntry };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
