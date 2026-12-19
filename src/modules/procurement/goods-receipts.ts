import { Prisma, InventoryCostingMethod, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { valueReceipt } from "@/modules/inventory/valuation-calculations";
import { postOperationalJournal } from "@/modules/finance/general-ledger";

export type ReceivePurchaseOrderInput = {
  purchaseOrderId: string;
  receiptNumber: string;
  warehouseId: string;
  lines: Array<{ purchaseOrderLineId: string; quantity: string }>;
};

async function withRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034" || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

/** Receives an approved PO into valued inventory atomically, supporting partial receipts and idempotent receipt numbers. */
export async function receivePurchaseOrder(tenant: TenantContext, input: ReceivePurchaseOrderInput) {
  assertPermission(tenant, PERMISSIONS.procurementManage);
  assertPermission(tenant, PERMISSIONS.stockReceive);
  const receiptNumber = input.receiptNumber.trim().toUpperCase();
  if (!receiptNumber || receiptNumber.length > 80) throw new Error("Receipt number must contain between 1 and 80 characters.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("A receipt must contain between 1 and 100 lines.");
  const requested = input.lines.map((line) => {
    let quantity: Prisma.Decimal;
    try { quantity = new Prisma.Decimal(line.quantity); } catch { throw new Error("Receipt quantity must be a valid decimal."); }
    if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > 4) throw new Error("Receipt quantity must be positive and have no more than four decimal places.");
    return { purchaseOrderLineId: line.purchaseOrderLineId, quantity };
  });
  if (new Set(requested.map((line) => line.purchaseOrderLineId)).size !== requested.length) throw new Error("A purchase order line may appear only once per receipt.");
  return withRetry(() => prisma.$transaction(async (tx) => {
    const [order, warehouse, organization] = await Promise.all([
      tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId, organizationId: tenant.organizationId }, include: { lines: { orderBy: { lineNumber: "asc" } } } }),
      tx.warehouse.findFirst({ where: { id: input.warehouseId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } }),
      tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true, defaultCostingMethod: true } }),
    ]);
    if (!order || !warehouse || !organization) throw new Error("Purchase order, warehouse, or organization was not found.");
    if (order.status !== "APPROVED" && order.status !== "PARTIALLY_RECEIVED") throw new Error("Only approved purchase orders can receive goods.");
    const priorLines = await tx.purchaseOrderReceiptLine.findMany({ where: { organizationId: tenant.organizationId, receipt: { purchaseOrderId: order.id } }, select: { purchaseOrderLineId: true, quantity: true } });
    const receivedByLine = new Map<string, Prisma.Decimal>();
    for (const prior of priorLines) receivedByLine.set(prior.purchaseOrderLineId, (receivedByLine.get(prior.purchaseOrderLineId) ?? new Prisma.Decimal(0)).plus(prior.quantity));
    const orderLines = new Map(order.lines.map((line) => [line.id, line]));
    const normalized = requested.map((line) => {
      const orderLine = orderLines.get(line.purchaseOrderLineId);
      if (!orderLine || !orderLine.productId) throw new Error("Each received line must reference a product line on this purchase order.");
      const remaining = orderLine.quantity.minus(receivedByLine.get(orderLine.id) ?? new Prisma.Decimal(0));
      if (line.quantity.gt(remaining)) throw new Error("Receipt quantity exceeds the outstanding purchase order quantity.");
      return { ...line, orderLine, productId: orderLine.productId };
    });
    const receipt = await tx.purchaseOrderReceipt.create({ data: { organizationId: tenant.organizationId, purchaseOrderId: order.id, receiptNumber, warehouseId: warehouse.id } });
    let receiptValue = new Prisma.Decimal(0);
    for (const line of normalized) {
      receiptValue = receiptValue.plus(line.quantity.mul(line.orderLine.unitCost));
      const product = await tx.product.findFirst({ where: { id: line.productId, organizationId: tenant.organizationId, isActive: true }, select: { id: true, costingMethod: true } });
      if (!product) throw new Error("A received product is unavailable in this organization.");
      const method = product.costingMethod ?? organization.defaultCostingMethod;
      const occurredAt = new Date();
      const movement = await tx.stockMovement.create({ data: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id, type: StockMovementType.RECEIPT, quantity: line.quantity, unitCost: line.orderLine.unitCost, reference: "PO-RECEIPT-" + receipt.id, note: "Goods received against " + order.orderNumber, occurredAt } });
      let quantityDelta: Prisma.Decimal;
      let valueDelta: Prisma.Decimal;
      if (method === InventoryCostingMethod.FIFO) {
        const valued = valueReceipt({ method, layers: [], movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) }, layerId: movement.id, quantity: line.quantity, unitCost: line.orderLine.unitCost });
        quantityDelta = valued.quantityDelta;
        valueDelta = valued.valueDelta;
        await tx.inventoryCostLayer.create({ data: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id, sourceMovementId: movement.id, originalQuantity: line.quantity, remainingQuantity: line.quantity, unitCost: line.orderLine.unitCost } });
      } else {
        const current = await tx.movingAverageBalance.findUnique({ where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id } } });
        const valued = valueReceipt({ method, layers: [], movingAverage: { quantity: current?.quantityOnHand ?? new Prisma.Decimal(0), inventoryValue: current?.inventoryValue ?? new Prisma.Decimal(0) }, layerId: movement.id, quantity: line.quantity, unitCost: line.orderLine.unitCost });
        quantityDelta = valued.quantityDelta;
        valueDelta = valued.valueDelta;
        await tx.movingAverageBalance.upsert({ where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id } }, create: { organizationId: tenant.organizationId, productId: product.id, warehouseId: warehouse.id, quantityOnHand: valued.movingAverage.quantity, inventoryValue: valued.movingAverage.inventoryValue, averageUnitCost: valued.movingAverage.averageUnitCost }, update: { quantityOnHand: valued.movingAverage.quantity, inventoryValue: valued.movingAverage.inventoryValue, averageUnitCost: valued.movingAverage.averageUnitCost } });
      }
      await tx.inventoryValuationEntry.create({ data: { organizationId: tenant.organizationId, stockMovementId: movement.id, productId: product.id, warehouseId: warehouse.id, method, quantityDelta, valueDelta, currency: organization.currency, occurredAt } });
      await tx.purchaseOrderReceiptLine.create({ data: { organizationId: tenant.organizationId, receiptId: receipt.id, purchaseOrderLineId: line.orderLine.id, stockMovementId: movement.id, quantity: line.quantity, unitCost: line.orderLine.unitCost } });
    }
    if (receiptValue.gt(0)) {
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("GR-" + receipt.id).slice(0, 64),
        sourceType: "GOODS_RECEIPT",
        sourceId: receipt.id,
        description: "Inventory received against purchase order " + order.orderNumber,
        postingDate: receipt.receivedAt,
        currency: organization.currency,
        lines: [
          { accountCode: "1200", mappingKey: "INVENTORY", debit: receiptValue, description: "Inventory received" },
          { accountCode: "2200", mappingKey: "GOODS_RECEIVED_NOT_INVOICED", credit: receiptValue, description: "Goods received not invoiced" },
        ],
      });
    }
    const receivableLines = order.lines.filter((line) => line.productId !== null);
    const allReceived = receivableLines.length > 0 && receivableLines.every((line) => line.quantity.lte((receivedByLine.get(line.id) ?? new Prisma.Decimal(0)).plus(normalized.find((item) => item.orderLine.id === line.id)?.quantity ?? new Prisma.Decimal(0))));
    await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: allReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "procurement.receipt.posted", entityType: "PurchaseOrderReceipt", entityId: receipt.id, metadata: { purchaseOrderId: order.id, receiptNumber, warehouseId: warehouse.id, lineCount: normalized.length } } });
    return tx.purchaseOrderReceipt.findFirstOrThrow({ where: { id: receipt.id, organizationId: tenant.organizationId }, include: { lines: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}