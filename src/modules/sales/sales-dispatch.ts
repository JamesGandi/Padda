import { InventoryCostingMethod, Prisma, StockMovementType, StockReservationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { valueIssue } from "@/modules/inventory/valuation-calculations";
import { postOperationalJournal } from "@/modules/finance/general-ledger";

async function withSerializableRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
      if (!retryable || attempt >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

export type DispatchSalesOrderInput = {
  salesOrderId: string;
  dispatchNumber: string;
  lines: Array<{ salesOrderLineId: string; quantity: string }>;
};

/** Posts a partial or complete dispatch, consuming reservations and valuing stock issues atomically. */
export async function dispatchSalesOrder(tenant: TenantContext, input: DispatchSalesOrderInput) {
  assertPermission(tenant, PERMISSIONS.salesManage);
  assertPermission(tenant, PERMISSIONS.stockIssue);
  const dispatchNumber = input.dispatchNumber.trim().toUpperCase();
  if (!dispatchNumber || dispatchNumber.length > 64) throw new Error("Dispatch number must contain between 1 and 64 characters.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("A dispatch must contain between 1 and 100 lines.");
  const lines = input.lines.map((line) => {
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > 4) throw new Error("Dispatch quantity must be positive and have no more than four decimal places.");
    return { salesOrderLineId: line.salesOrderLineId.trim(), quantity };
  });
  if (new Set(lines.map((line) => line.salesOrderLineId)).size !== lines.length) throw new Error("A sales order line can appear only once in a dispatch.");

  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const order = await tx.salesOrder.findFirst({
      where: { id: input.salesOrderId, organizationId: tenant.organizationId },
      include: { lines: { orderBy: { lineNumber: "asc" }, include: { reservation: true, product: { select: { id: true, costingMethod: true } } } } },
    });
    if (!order) throw new Error("Sales order not found in this organization.");
    if (order.status !== "CONFIRMED") throw new Error("Only confirmed sales orders can be dispatched.");
    const selected = lines.map((requested) => {
      const line = order.lines.find((candidate) => candidate.id === requested.salesOrderLineId);
      if (!line || !line.productId || !line.reservation) throw new Error("Dispatch lines must reference reserved inventory products on this order.");
      if (line.reservation.status !== StockReservationStatus.ACTIVE) throw new Error("The stock reservation is no longer active.");
      const remaining = line.reservation.quantity.minus(line.reservation.fulfilledQuantity);
      if (requested.quantity.gt(remaining)) throw new Error("Dispatch quantity exceeds the unfulfilled reserved quantity.");
      return { ...requested, line, reservation: line.reservation, remaining };
    });
    const warehouseIds = new Set(selected.map((item) => item.reservation.warehouseId));
    if (warehouseIds.size !== 1) throw new Error("A single dispatch must use one reserved warehouse.");
    const warehouseId = selected[0].reservation.warehouseId;
    const [warehouse, organization] = await Promise.all([
      tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } }),
      tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true, defaultCostingMethod: true } }),
    ]);
    if (!warehouse || !organization) throw new Error("Reserved warehouse or organization was not found.");
    const dispatch = await tx.salesOrderDispatch.create({
      data: { organizationId: tenant.organizationId, salesOrderId: order.id, warehouseId, dispatchNumber },
    });

    let dispatchCost = new Prisma.Decimal(0);

    for (const item of selected) {
      const product = item.line.product;
      if (!product) throw new Error("Inventory product was not found.");
      const method = product.costingMethod ?? organization.defaultCostingMethod;
      const occurredAt = new Date();
      const movement = await tx.stockMovement.create({
        data: { organizationId: tenant.organizationId, productId: product.id, warehouseId, type: StockMovementType.ISSUE, quantity: item.quantity, reference: dispatchNumber, note: `Sales dispatch ${dispatchNumber} · ${order.orderNumber}`, occurredAt },
      });
      let quantityDelta: Prisma.Decimal;
      let valueDelta: Prisma.Decimal;
      let allocations: Array<{ layerId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal; value: Prisma.Decimal }> = [];
      if (method === InventoryCostingMethod.FIFO) {
        const layers = await tx.inventoryCostLayer.findMany({
          where: { organizationId: tenant.organizationId, productId: product.id, warehouseId, remainingQuantity: { gt: 0 } },
          orderBy: [{ sourceMovement: { occurredAt: "asc" } }, { id: "asc" }],
          select: { id: true, remainingQuantity: true, unitCost: true },
        });
        const result = valueIssue({ method, layers, movingAverage: { quantity: new Prisma.Decimal(0), inventoryValue: new Prisma.Decimal(0) }, quantity: item.quantity });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        allocations = result.allocations;
        for (const layer of result.fifoLayers) {
          const previous = layers.find((candidate) => candidate.id === layer.id);
          if (previous && !previous.remainingQuantity.equals(layer.remainingQuantity)) {
            await tx.inventoryCostLayer.update({ where: { id: layer.id }, data: { remainingQuantity: layer.remainingQuantity } });
          }
        }
      } else {
        const current = await tx.movingAverageBalance.findUnique({
          where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId } },
        });
        const result = valueIssue({
          method, layers: [],
          movingAverage: { quantity: current?.quantityOnHand ?? new Prisma.Decimal(0), inventoryValue: current?.inventoryValue ?? new Prisma.Decimal(0) },
          quantity: item.quantity,
        });
        quantityDelta = result.quantityDelta;
        valueDelta = result.valueDelta;
        const averageUnitCost = result.movingAverage.quantity.isZero() ? new Prisma.Decimal(0) : result.movingAverage.inventoryValue.div(result.movingAverage.quantity);
        await tx.movingAverageBalance.upsert({
          where: { organizationId_productId_warehouseId: { organizationId: tenant.organizationId, productId: product.id, warehouseId } },
          create: { organizationId: tenant.organizationId, productId: product.id, warehouseId, quantityOnHand: result.movingAverage.quantity, inventoryValue: result.movingAverage.inventoryValue, averageUnitCost },
          update: { quantityOnHand: result.movingAverage.quantity, inventoryValue: result.movingAverage.inventoryValue, averageUnitCost },
        });
      }
      dispatchCost = dispatchCost.plus(valueDelta.abs());
      const valuation = await tx.inventoryValuationEntry.create({
        data: { organizationId: tenant.organizationId, stockMovementId: movement.id, productId: product.id, warehouseId, method, quantityDelta, valueDelta, currency: organization.currency, occurredAt },
      });
      if (allocations.length > 0) await tx.inventoryCostAllocation.createMany({
        data: allocations.map((allocation) => ({ organizationId: tenant.organizationId, valuationEntryId: valuation.id, costLayerId: allocation.layerId, quantity: allocation.quantity, unitCost: allocation.unitCost, value: allocation.value })),
      });
      await tx.salesOrderDispatchLine.create({
        data: { organizationId: tenant.organizationId, dispatchId: dispatch.id, salesOrderLineId: item.line.id, reservationId: item.reservation.id, stockMovementId: movement.id, quantity: item.quantity },
      });
      const fulfilledQuantity = item.reservation.fulfilledQuantity.plus(item.quantity);
      await tx.stockReservation.update({
        where: { id: item.reservation.id },
        data: { fulfilledQuantity, status: fulfilledQuantity.gte(item.reservation.quantity) ? StockReservationStatus.FULFILLED : StockReservationStatus.ACTIVE },
      });
      await tx.auditEvent.create({
        data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "inventory.valuation.posted", entityType: "InventoryValuationEntry", entityId: valuation.id, metadata: { movementId: movement.id, dispatchId: dispatch.id, dispatchNumber, method, quantityDelta: quantityDelta.toString(), valueDelta: valueDelta.toString() } },
      });
    }
    if (dispatchCost.gt(0)) {
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("SD-" + dispatch.id).slice(0, 64),
        sourceType: "SALES_DISPATCH",
        sourceId: dispatch.id,
        description: "Cost of goods sold for dispatch " + dispatchNumber,
        postingDate: dispatch.dispatchedAt,
        currency: organization.currency,
        lines: [
          { accountCode: "5000", mappingKey: "COST_OF_GOODS_SOLD", debit: dispatchCost, description: "Cost of goods sold" },
          { accountCode: "1200", mappingKey: "INVENTORY", credit: dispatchCost, description: "Inventory issued" },
        ],
      });
    }
    const refreshed = await tx.salesOrder.findFirstOrThrow({
      where: { id: order.id, organizationId: tenant.organizationId },
      include: { lines: { include: { reservation: true } } },
    });
    const productLines = refreshed.lines.filter((line) => line.productId);
    const fullyFulfilled = productLines.length > 0 && productLines.every((line) => line.reservation?.status === StockReservationStatus.FULFILLED);
    if (fullyFulfilled) await tx.salesOrder.updateMany({
      where: { id: order.id, organizationId: tenant.organizationId, status: "CONFIRMED" },
      data: { status: "COMPLETED" },
    });
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.dispatch.posted", entityType: "SalesOrderDispatch", entityId: dispatch.id, metadata: { salesOrderId: order.id, orderNumber: order.orderNumber, dispatchNumber, lineCount: selected.length, fullyFulfilled } },
    });
    return tx.salesOrderDispatch.findFirstOrThrow({ where: { id: dispatch.id, organizationId: tenant.organizationId }, include: { lines: { include: { stockMovement: { include: { valuationEntry: true } }, salesOrderLine: true } }, warehouse: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}