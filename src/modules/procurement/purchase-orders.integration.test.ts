import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createPurchaseOrder, decidePurchaseOrder, listPurchaseOrders, PurchaseOrderNumberUnavailableError } from "./purchase-orders";
import { receivePurchaseOrder } from "./goods-receipts";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("purchase order foundation", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("creates auditable tenant-scoped drafts without changing inventory", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `procurement-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Procurement tenant", slug: `procurement-${suffix}` } });
    const other = await prisma.organization.create({ data: { name: "Other procurement tenant", slug: `other-procurement-${suffix}` } });
    organizationIds.push(organization.id, other.id);
    const supplier = await prisma.supplier.create({ data: { organizationId: organization.id, code: "SUP-1", name: "Northern Mills" } });
    const foreignSupplier = await prisma.supplier.create({ data: { organizationId: other.id, code: "SUP-1", name: "Foreign Supplier" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: "FLOUR-1", name: "Flour 25kg" } });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "MAIN", name: "Main warehouse" } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "test-membership", permissions: new Set([PERMISSIONS.procurementRead, PERMISSIONS.procurementManage, PERMISSIONS.stockReceive]) };
    const order = await createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "po-001", lines: [{ productId: product.id, quantity: "4", unitCost: "8500.25" }] });
    expect(order.orderNumber).toBe("PO-001");
    expect(order.status).toBe("DRAFT");
    expect(order.currency).toBe("NGN");
    expect(order.subtotal.toString()).toBe("34001");
    expect(order.lines).toHaveLength(1);
    await expect(createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "PO-001", lines: [{ description: "Duplicate", quantity: "1", unitCost: "1" }] })).rejects.toBeInstanceOf(PurchaseOrderNumberUnavailableError);
    await expect(createPurchaseOrder(tenant, { supplierId: foreignSupplier.id, orderNumber: "PO-002", lines: [{ description: "Invalid tenant", quantity: "1", unitCost: "1" }] })).rejects.toThrow("Active supplier not found");
    expect(await listPurchaseOrders(tenant)).toHaveLength(1);
    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.order.draft_created", entityId: order.id } })).toBe(1);
    const approved = await decidePurchaseOrder(tenant, order.id, "approve");
    expect(approved.status).toBe("APPROVED");
    await expect(decidePurchaseOrder(tenant, order.id, "cancel")).rejects.toThrow("Only a draft purchase order");
    const cancellable = await createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "PO-003", lines: [{ description: "Packaging", quantity: "2", unitCost: "100" }] });
    const cancelled = await decidePurchaseOrder(tenant, cancellable.id, "cancel");
    expect(cancelled.status).toBe("CANCELLED");
    await expect(decidePurchaseOrder({ ...tenant, permissions: new Set() }, cancellable.id, "approve")).rejects.toBeInstanceOf(ForbiddenPermissionError);
    await expect(decidePurchaseOrder({ ...tenant, organizationId: other.id }, approved.id, "cancel")).rejects.toThrow("Only a draft purchase order");
    const firstReceipt = await receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-001", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "2" }] });
    expect(firstReceipt.lines).toHaveLength(1);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("PARTIALLY_RECEIVED");
    await expect(receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-001", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "1" }] })).rejects.toThrow();
    const secondReceipt = await receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-002", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "2" }] });
    expect(secondReceipt.lines).toHaveLength(1);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("RECEIVED");
    await expect(receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-003", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "0.1" }] })).rejects.toThrow("Only approved purchase orders");
    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id, reference: { startsWith: "PO-RECEIPT-" } } })).toBe(2);
    expect(await prisma.inventoryValuationEntry.count({ where: { organizationId: organization.id } })).toBe(2);
    expect(await prisma.movingAverageBalance.findUniqueOrThrow({ where: { organizationId_productId_warehouseId: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id } } })).toMatchObject({ quantityOnHand: { equals: expect.anything() } });
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.receipt.posted" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.order.approved", entityId: order.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.order.cancelled", entityId: cancellable.id } })).toBe(1);
    await expect(listPurchaseOrders({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
});