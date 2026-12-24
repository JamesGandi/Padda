import { randomUUID } from "node:crypto";
import { InventoryCostingMethod, Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { valueIssue, valueReceipt } from "./valuation-calculations";
import { postOperationalJournal } from "@/modules/finance/general-ledger";


function parseInventoryDecimal(value: string, label: string): Prisma.Decimal {
  let decimal: Prisma.Decimal;
  try {
    decimal = new Prisma.Decimal(value);
  } catch {
    throw new Error(`${label} must be a valid decimal.`);
  }
  if (!decimal.isFinite()) throw new Error(`${label} must be a valid decimal.`);
  return decimal;
}

function assertInventoryQuantity(value: Prisma.Decimal, label: string, allowZero = false) {
  if (!value.isFinite()) {
    throw new Error(`${label} must be a valid decimal.`);
  }
  if ((allowZero ? value.lt(0) : value.lte(0)) || value.decimalPlaces() > 4) {
    throw new Error(`${label} must be ${allowZero ? "non-negative" : "positive"} and have no more than four decimal places.`);
  }
}

function assertValidMovementDate(value: Date) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error("Stock movement date must be a valid date.");
  }
}

async function withSerializableRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
      if (!retryable || attempt >= maxAttempts) throw error;
      // Small bounded backoff; the entire transaction callback is rerun.
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

export type PostValuedMovementInput = {
  productId: string;
  warehouseId: string;
  type: "RECEIPT" | "ISSUE" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT";
  quantity: string;
  unitCost?: string;
  reference?: string;
  note?: string;
  occurredAt?: Date;
  receiptPurpose?: "OPENING_BALANCE";
};

async function postManualMovementCounterJournal(tx: Prisma.TransactionClient, tenant: TenantContext, input: { type: "RECEIPT" | "ISSUE"; movementId: string; note?: string; occurredAt: Date; currency: string; value: Prisma.Decimal }) {
  if (input.value.isZero()) return;
  if (input.type === "RECEIPT") {
    await postOperationalJournal(tx, tenant, {
      journalNumber: ("IO-" + input.movementId).slice(0, 64), sourceType: "INVENTORY_OPENING_STOCK", sourceId: input.movementId,
      description: input.note?.trim() || "Opening inventory balance", postingDate: input.occurredAt, currency: input.currency,
      lines: [
        { accountCode: "1200", mappingKey: "INVENTORY", debit: input.value, description: "Opening inventory recognized" },
        { accountCode: "3200", mappingKey: "INVENTORY_OPENING_BALANCE", credit: input.value, description: "Opening balance clearing" },
      ],
    });
    return;
  }
  await postOperationalJournal(tx, tenant, {
    journalNumber: ("II-" + input.movementId).slice(0, 64), sourceType: "INVENTORY_INTERNAL_ISSUE", sourceId: input.movementId,
    description: input.note?.trim() || "Inventory issued for internal use", postingDate: input.occurredAt, currency: input.currency,
    lines: [
      { accountCode: "6000", mappingKey: "INVENTORY_INTERNAL_USE", debit: input.value, description: "Internal inventory use" },
      { accountCode: "1200", mappingKey: "INVENTORY", credit: input.value, description: "Inventory issued" },
    ],
  });
}

/**
 * Posts receipts, issues and manual adjustments with their financial valuation
 * in the same serializable transaction. Transfers and physical counts have
 * dedicated workflows because they need paired or count-derived cost handling.
 */
export async function postValuedStockMovement(
  tenant: TenantContext,
  input: PostValuedMovementInput,
) {
  const allowedTypes = new Set<string>([
    StockMovementType.RECEIPT,
    StockMovementType.ISSUE,
    StockMovementType.ADJUSTMENT_IN,
    StockMovementType.ADJUSTMENT_OUT,
  ]);
  if (!allowedTypes.has(input.type)) throw new Error("Unsupported valued stock movement type.");
  if (input.type === StockMovementType.RECEIPT && input.receiptPurpose !== "OPENING_BALANCE") throw new Error("Opening stock receipts must use the dedicated opening-stock workflow.");

  const inbound = input.type === StockMovementType.RECEIPT || input.type === StockMovementType.ADJUSTMENT_IN;
  if (input.type === StockMovementType.RECEIPT) assertPermission(tenant, PERMISSIONS.stockReceive);
  else if (input.type === StockMovementType.ISSUE) assertPermission(tenant, PERMISSIONS.stockIssue);
  else assertPermission(tenant, PERMISSIONS.stockAdjust);

  const quantity = parseInventoryDecimal(input.quantity, "Quantity");
  assertInventoryQuantity(quantity, "Quantity");
  if (inbound && input.unitCost === undefined) {
    throw new Error("A unit cost is required for a valued stock receipt.");
  }
  let unitCost: Prisma.Decimal | undefined;
  if (input.unitCost !== undefined) {
    unitCost = parseInventoryDecimal(input.unitCost, "Unit cost");
    if (!unitCost.isFinite() || unitCost.lt(0) || unitCost.decimalPlaces() > 4) {
      throw new Error("Unit cost must be non-negative and have no more than four decimal places.");
    }
  }
  const occurredAt = input.occurredAt ?? new Date();
  assertValidMovementDate(occurredAt);

  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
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
        orderBy: [{ sourceMovement: { occurredAt: "asc" } }, { id: "asc" }],
        select: { id: true, remainingQuantity: true, unitCost: true },
      });
      if (inbound) {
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
        if ((input.type === StockMovementType.ADJUSTMENT_IN || input.type === StockMovementType.ADJUSTMENT_OUT) && !valueDelta.isZero()) {
          const adjustmentValue = valueDelta.abs();
          await postOperationalJournal(tx, tenant, {
            journalNumber: ("IA-" + movement.id).slice(0, 64),
            sourceType: "STOCK_ADJUSTMENT", sourceId: movement.id,
            description: input.note?.trim() || "Inventory adjustment", postingDate: occurredAt, currency: organization.currency,
            lines: input.type === StockMovementType.ADJUSTMENT_IN
              ? [
                  { accountCode: "1200", mappingKey: "INVENTORY", debit: adjustmentValue, description: "Inventory adjustment increase" },
                  { accountCode: "4100", mappingKey: "INVENTORY_ADJUSTMENT_GAIN", credit: adjustmentValue, description: "Inventory adjustment gain" },
                ]
              : [
                  { accountCode: "5100", mappingKey: "INVENTORY_ADJUSTMENT_LOSS", debit: adjustmentValue, description: "Inventory adjustment loss" },
                  { accountCode: "1200", mappingKey: "INVENTORY", credit: adjustmentValue, description: "Inventory adjustment decrease" },
                ],
          });
        }
        if (input.type === StockMovementType.RECEIPT || input.type === StockMovementType.ISSUE) {
          await postManualMovementCounterJournal(tx, tenant, { type: input.type, movementId: movement.id, note: input.note, occurredAt, currency: organization.currency, value: valueDelta.abs() });
        }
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
      const result = inbound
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
    if ((input.type === StockMovementType.ADJUSTMENT_IN || input.type === StockMovementType.ADJUSTMENT_OUT) && !valueDelta.isZero()) {
      const adjustmentValue = valueDelta.abs();
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("IA-" + movement.id).slice(0, 64),
        sourceType: "STOCK_ADJUSTMENT", sourceId: movement.id,
        description: input.note?.trim() || "Inventory adjustment", postingDate: occurredAt, currency: organization.currency,
        lines: input.type === StockMovementType.ADJUSTMENT_IN
          ? [
              { accountCode: "1200", mappingKey: "INVENTORY", debit: adjustmentValue, description: "Inventory adjustment increase" },
              { accountCode: "4100", mappingKey: "INVENTORY_ADJUSTMENT_GAIN", credit: adjustmentValue, description: "Inventory adjustment gain" },
            ]
          : [
              { accountCode: "5100", mappingKey: "INVENTORY_ADJUSTMENT_LOSS", debit: adjustmentValue, description: "Inventory adjustment loss" },
              { accountCode: "1200", mappingKey: "INVENTORY", credit: adjustmentValue, description: "Inventory adjustment decrease" },
            ],
      });
    }

    if (input.type === StockMovementType.RECEIPT || input.type === StockMovementType.ISSUE) {
      await postManualMovementCounterJournal(tx, tenant, { type: input.type, movementId: movement.id, note: input.note, occurredAt, currency: organization.currency, value: valueDelta.abs() });
    }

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
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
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
  const quantity = parseInventoryDecimal(input.quantity, "Transfer quantity");
  assertInventoryQuantity(quantity, "Transfer quantity");
  const occurredAt = input.occurredAt ?? new Date();
  assertValidMovementDate(occurredAt);

  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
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
        orderBy: [{ sourceMovement: { occurredAt: "asc" } }, { id: "asc" }],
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
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}


export type PostValuedReconciliationInput = {
  productId: string;
  warehouseId: string;
  countedQuantity: string;
  surplusUnitCost?: string;
  note?: string;
};

/**
 * Posts a physical count variance together with its financial valuation.
 * A surplus must have an explicit unit cost; a shortage consumes existing
 * FIFO layers or the moving-average pool. No unvalued adjustment is created.
 */
export async function postValuedStockReconciliation(
  tenant: TenantContext,
  input: PostValuedReconciliationInput,
) {
  assertPermission(tenant, PERMISSIONS.stockAdjust);
  const countedQuantity = parseInventoryDecimal(input.countedQuantity, "Counted quantity");
  assertInventoryQuantity(countedQuantity, "Counted quantity", true);
  let surplusUnitCost: Prisma.Decimal | undefined;
  if (input.surplusUnitCost !== undefined && input.surplusUnitCost.trim() !== "") {
    surplusUnitCost = parseInventoryDecimal(input.surplusUnitCost, "Surplus unit cost");
    assertInventoryQuantity(surplusUnitCost, "Surplus unit cost", true);
  }

  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const [product, warehouse, organization, entries] = await Promise.all([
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
      tx.stockMovement.findMany({
        where: { organizationId: tenant.organizationId, productId: input.productId, warehouseId: input.warehouseId },
        select: { type: true, quantity: true },
      }),
    ]);
    if (!product || !warehouse || !organization) {
      throw new Error("Product, warehouse, or organization was not found.");
    }
    const systemQuantity = entries.reduce((balance, entry) => {
      const inbound = entry.type === StockMovementType.RECEIPT ||
        entry.type === StockMovementType.ADJUSTMENT_IN ||
        entry.type === StockMovementType.TRANSFER_IN;
      return inbound ? balance.plus(entry.quantity) : balance.minus(entry.quantity);
    }, new Prisma.Decimal(0));
    const difference = countedQuantity.minus(systemQuantity);
    const reference = `REC-${randomUUID()}`;
    const method = product.costingMethod ?? organization.defaultCostingMethod;

    if (difference.isZero()) {
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId, actorUserId: tenant.userId,
          action: "inventory.stock_reconciliation.no_change", entityType: "StockReconciliation",
          entityId: reference,
          metadata: { productId: product.id, warehouseId: warehouse.id, systemQuantity: systemQuantity.toString(), countedQuantity: countedQuantity.toString(), difference: "0" },
        },
      });
      return { reference, systemQuantity, countedQuantity, difference, movement: null, valuation: null };
    }
    if (difference.isPositive() && surplusUnitCost === undefined) {
      throw new Error("A unit cost is required when the physical count exceeds recorded stock.");
    }

    const type = difference.isPositive() ? StockMovementType.ADJUSTMENT_IN : StockMovementType.ADJUSTMENT_OUT;
    const quantity = difference.abs();
    const occurredAt = new Date();
    const movement = await tx.stockMovement.create({
      data: {
        organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id,
        type, quantity, unitCost: difference.isPositive() ? surplusUnitCost : undefined,
        reference, note: input.note?.trim() || "Physical stock reconciliation", occurredAt,
      },
    });

    let quantityDelta: Prisma.Decimal;
    let valueDelta: Prisma.Decimal;
    let fifoAllocations: Array<{ layerId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal; value: Prisma.Decimal }> = [];
    if (method === InventoryCostingMethod.FIFO) {
      const layers = await tx.inventoryCostLayer.findMany({
        where: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id, remainingQuantity: { gt: 0 } },
        orderBy: [{ sourceMovement: { occurredAt: "asc" } }, { id: "asc" }],
        select: { id: true, remainingQuantity: true, unitCost: true },
      });
      if (difference.isPositive()) {
        const result = valueReceipt({
          method, layers, movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) },
          layerId: movement.id, quantity, unitCost: surplusUnitCost!,
        });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        await tx.inventoryCostLayer.create({
          data: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id, sourceMovementId: movement.id, originalQuantity: quantity, remainingQuantity: quantity, unitCost: surplusUnitCost! },
        });
      } else {
        const result = valueIssue({
          method, layers, movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) }, quantity,
        });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        fifoAllocations = result.allocations;
        for (const layer of result.fifoLayers) {
          const previous = layers.find((item) => item.id === layer.id);
          if (previous && !previous.remainingQuantity.equals(layer.remainingQuantity)) {
            await tx.inventoryCostLayer.update({ where: { id: layer.id }, data: { remainingQuantity: layer.remainingQuantity } });
          }
        }
      }
    } else {
      const current = await tx.movingAverageBalance.findUnique({
        where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id } },
      });
      const state = { quantity: current?.quantityOnHand ?? new Prisma.Decimal(0), inventoryValue: current?.inventoryValue ?? new Prisma.Decimal(0) };
      const result = difference.isPositive()
        ? valueReceipt({ method, layers: [], movingAverage: state, layerId: movement.id, quantity, unitCost: surplusUnitCost! })
        : valueIssue({ method, layers: [], movingAverage: state, quantity });
      quantityDelta = result.quantityDelta;
      valueDelta = result.valueDelta;
      const averageUnitCost = result.movingAverage.quantity.isZero()
        ? new Prisma.Decimal(0)
        : result.movingAverage.inventoryValue.div(result.movingAverage.quantity);
      await tx.movingAverageBalance.upsert({
        where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id } },
        create: {
          organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id,
          quantityOnHand: result.movingAverage.quantity, inventoryValue: result.movingAverage.inventoryValue,
          averageUnitCost,
        },
        update: {
          quantityOnHand: result.movingAverage.quantity, inventoryValue: result.movingAverage.inventoryValue,
          averageUnitCost,
        },
      });
    }

    const valuation = await tx.inventoryValuationEntry.create({
      data: {
        organizationId: tenant.organizationId, stockMovementId: movement.id, productId: product.id,
        warehouseId: warehouse.id, method, quantityDelta, valueDelta, currency: organization.currency, occurredAt,
      },
    });
    if (fifoAllocations.length > 0) {
      await tx.inventoryCostAllocation.createMany({
        data: fifoAllocations.map((allocation) => ({
          organizationId: tenant.organizationId,
          valuationEntryId: valuation.id,
          costLayerId: allocation.layerId,
          quantity: allocation.quantity,
          unitCost: allocation.unitCost,
          value: allocation.value,
        })),
      });
    }
    if (!valueDelta.isZero()) {
      const adjustmentValue = valueDelta.abs();
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("IR-" + movement.id).slice(0, 64),
        sourceType: "STOCK_RECONCILIATION", sourceId: movement.id,
        description: input.note?.trim() || "Physical stock reconciliation", postingDate: occurredAt, currency: organization.currency,
        lines: difference.isPositive()
          ? [
              { accountCode: "1200", mappingKey: "INVENTORY", debit: adjustmentValue, description: "Physical count surplus" },
              { accountCode: "4100", mappingKey: "INVENTORY_ADJUSTMENT_GAIN", credit: adjustmentValue, description: "Inventory count gain" },
            ]
          : [
              { accountCode: "5100", mappingKey: "INVENTORY_ADJUSTMENT_LOSS", debit: adjustmentValue, description: "Physical count shortage" },
              { accountCode: "1200", mappingKey: "INVENTORY", credit: adjustmentValue, description: "Inventory count decrease" },
            ],
      });
    }

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId, actorUserId: tenant.userId,
        action: "inventory.stock_reconciliation.valued", entityType: "InventoryValuationEntry",
        entityId: valuation.id,
        metadata: { movementId: movement.id, reference, method, systemQuantity: systemQuantity.toString(), countedQuantity: countedQuantity.toString(), difference: difference.toString(), valueDelta: valueDelta.toString() },
      },
    });
    return { reference, systemQuantity, countedQuantity, difference, movement, valuation };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}
