import { Prisma, StockMovementType, StockReservationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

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

function signedStock(type: StockMovementType, quantity: Prisma.Decimal) {
  return type === StockMovementType.RECEIPT || type === StockMovementType.ADJUSTMENT_IN || type === StockMovementType.TRANSFER_IN ? quantity : quantity.neg();
}

/** Confirms a draft and reserves its product quantities without changing physical stock. */
export async function confirmSalesOrder(tenant: TenantContext, salesOrderId: string, warehouseId: string) {
  assertPermission(tenant, PERMISSIONS.salesManage);
  assertPermission(tenant, PERMISSIONS.stockRead);
  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const [order, warehouse] = await Promise.all([
      tx.salesOrder.findFirst({ where: { id: salesOrderId, organizationId: tenant.organizationId }, include: { lines: { orderBy: { lineNumber: "asc" } } } }),
      tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } }),
    ]);
    if (!order) throw new Error("Sales order not found in this organization.");
    if (!warehouse) throw new Error("Active warehouse not found in this organization.");
    if (order.status !== "DRAFT") throw new Error("Only draft sales orders can be confirmed.");
    const productLines = order.lines.filter((line) => line.productId);
    if (productLines.length === 0) throw new Error("The order has no inventory product lines to reserve.");
    const required = new Map<string, Prisma.Decimal>();
    for (const line of productLines) required.set(line.productId!, (required.get(line.productId!) ?? new Prisma.Decimal(0)).plus(line.quantity));
    const productIds = Array.from(required.keys());
    const activeProducts = await tx.product.findMany({ where: { id: { in: productIds }, organizationId: tenant.organizationId, isActive: true }, select: { id: true } });
    if (activeProducts.length !== productIds.length) throw new Error("One or more order products are no longer active in this organization.");
    const [movements, reservations] = await Promise.all([
      tx.stockMovement.groupBy({ by: ["productId", "type"], where: { organizationId: tenant.organizationId, warehouseId, productId: { in: productIds } }, _sum: { quantity: true } }),
      tx.stockReservation.findMany({ where: { organizationId: tenant.organizationId, warehouseId, productId: { in: productIds }, status: StockReservationStatus.ACTIVE }, select: { productId: true, quantity: true, fulfilledQuantity: true } }),
    ]);
    const onHand = new Map<string, Prisma.Decimal>();
    for (const row of movements) onHand.set(row.productId, (onHand.get(row.productId) ?? new Prisma.Decimal(0)).plus(signedStock(row.type, row._sum.quantity ?? new Prisma.Decimal(0))));
    const reserved = new Map<string, Prisma.Decimal>();
    for (const row of reservations) reserved.set(row.productId, (reserved.get(row.productId) ?? new Prisma.Decimal(0)).plus(row.quantity.minus(row.fulfilledQuantity)));
    for (const [productId, quantity] of required) {
      const available = (onHand.get(productId) ?? new Prisma.Decimal(0)).minus(reserved.get(productId) ?? new Prisma.Decimal(0));
      if (available.lt(quantity)) throw new Error("Insufficient available stock for one or more order lines.");
    }
    for (const line of productLines) await tx.stockReservation.create({ data: { organizationId: tenant.organizationId, salesOrderLineId: line.id, productId: line.productId!, warehouseId, quantity: line.quantity } });
    const changed = await tx.salesOrder.updateMany({ where: { id: order.id, organizationId: tenant.organizationId, status: "DRAFT" }, data: { status: "CONFIRMED" } });
    if (changed.count !== 1) throw new Error("Sales order changed before it could be confirmed.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.order.confirmed", entityType: "SalesOrder", entityId: order.id, metadata: { warehouseId, reservationCount: productLines.length } } });
    return tx.salesOrder.findFirstOrThrow({ where: { id: order.id, organizationId: tenant.organizationId }, include: { customer: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" }, include: { reservation: true } } } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

/** Cancels a draft/confirmed order and releases any still-active reservations. */
export async function cancelSalesOrder(tenant: TenantContext, salesOrderId: string) {
  assertPermission(tenant, PERMISSIONS.salesManage);
  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const order = await tx.salesOrder.findFirst({ where: { id: salesOrderId, organizationId: tenant.organizationId }, select: { id: true, status: true } });
    if (!order) throw new Error("Sales order not found in this organization.");
    if (order.status !== "DRAFT" && order.status !== "CONFIRMED") throw new Error("Only draft or confirmed orders can be cancelled.");
    await tx.stockReservation.updateMany({ where: { organizationId: tenant.organizationId, salesOrderLine: { salesOrderId: order.id }, status: StockReservationStatus.ACTIVE }, data: { status: StockReservationStatus.RELEASED } });
    const changed = await tx.salesOrder.updateMany({ where: { id: order.id, organizationId: tenant.organizationId, status: order.status }, data: { status: "CANCELLED" } });
    if (changed.count !== 1) throw new Error("Sales order changed before it could be cancelled.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.order.cancelled", entityType: "SalesOrder", entityId: order.id, metadata: { previousStatus: order.status } } });
    return { id: order.id, status: "CANCELLED" as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

/** Lists active reservations for the current organization only. */
export async function listActiveStockReservations(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.stockRead);
  return prisma.stockReservation.findMany({ where: { organizationId: tenant.organizationId, status: StockReservationStatus.ACTIVE }, include: { product: { select: { id: true, sku: true, name: true } }, warehouse: { select: { id: true, code: true, name: true } }, salesOrderLine: { include: { salesOrder: { select: { id: true, orderNumber: true } } } } }, orderBy: { createdAt: "asc" } });
}