import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createSalesOrder, listSalesOrders, SalesOrderNumberUnavailableError } from "./sales-orders";
import { cancelSalesOrder, confirmSalesOrder } from "./stock-reservations";
import { dispatchSalesOrder } from "./sales-dispatch";\nimport { createSalesInvoiceDraft, issueSalesInvoice } from "./sales-invoices";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("sales order foundation", () => {
  afterAll(async () => {
    for (const id of organizationIds) {
      await prisma.salesInvoice.deleteMany({ where: { organizationId: id } }).catch(() => undefined);\n      await prisma.salesOrderDispatch.deleteMany({ where: { organizationId: id } }).catch(() => undefined);
      await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    }
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("creates auditable tenant-scoped drafts without changing inventory", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `sales-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Sales tenant", slug: `sales-${suffix}` } });
    const other = await prisma.organization.create({ data: { name: "Other sales tenant", slug: `other-sales-${suffix}` } });
    organizationIds.push(organization.id, other.id);
    const customer = await prisma.customer.create({ data: { organizationId: organization.id, code: "CUS-1", name: "Northern Stores" } });
    const foreignCustomer = await prisma.customer.create({ data: { organizationId: other.id, code: "CUS-1", name: "Foreign Customer" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: "SKU-1", name: "Rice 50kg" } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "test-membership", permissions: new Set([PERMISSIONS.salesRead, PERMISSIONS.salesManage, PERMISSIONS.stockRead, PERMISSIONS.stockIssue, PERMISSIONS.invoicesRead, PERMISSIONS.invoicesManage]) };
    const order = await createSalesOrder(tenant, { customerId: customer.id, orderNumber: "so-001", lines: [{ productId: product.id, quantity: "2", unitPrice: "12500.50" }, { description: "Delivery", quantity: "1", unitPrice: "500" }] });
    expect(order.orderNumber).toBe("SO-001");
    expect(order.status).toBe("DRAFT");
    expect(order.currency).toBe("NGN");
    expect(order.subtotal.toString()).toBe("25501");
    expect(order.lines).toHaveLength(2);
    await expect(createSalesOrder(tenant, { customerId: customer.id, orderNumber: "SO-001", lines: [{ description: "Duplicate", quantity: "1", unitPrice: "1" }] })).rejects.toBeInstanceOf(SalesOrderNumberUnavailableError);
    await expect(createSalesOrder(tenant, { customerId: foreignCustomer.id, orderNumber: "SO-002", lines: [{ description: "Invalid tenant", quantity: "1", unitPrice: "1" }] })).rejects.toThrow("Active customer not found");
    expect(await listSalesOrders(tenant)).toHaveLength(1);
    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id } })).toBe(0);
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "MAIN", name: "Main warehouse" } });
    await prisma.stockMovement.create({ data: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, type: "RECEIPT", quantity: "5", unitCost: "100" } });
    const confirmed = await confirmSalesOrder(tenant, order.id, warehouse.id);
    expect(confirmed.status).toBe("CONFIRMED");
    expect(confirmed.lines.find((line) => line.productId)?.reservation?.quantity.toString()).toBe("2");
    const second = await createSalesOrder(tenant, { customerId: customer.id, orderNumber: "SO-002", lines: [{ productId: product.id, quantity: "4", unitPrice: "10" }] });
    await expect(confirmSalesOrder(tenant, second.id, warehouse.id)).rejects.toThrow("Insufficient available stock");
    await cancelSalesOrder(tenant, order.id);
    expect(await prisma.stockReservation.count({ where: { organizationId: organization.id, status: "ACTIVE" } })).toBe(0);
    const confirmedSecond = await confirmSalesOrder(tenant, second.id, warehouse.id);
    expect(confirmedSecond.status).toBe("CONFIRMED");
    await prisma.movingAverageBalance.create({ data: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, quantityOnHand: "5", inventoryValue: "500", averageUnitCost: "100" } });
    const firstDispatch = await dispatchSalesOrder(tenant, { salesOrderId: second.id, dispatchNumber: "DN-001", lines: [{ salesOrderLineId: confirmedSecond.lines[0].id, quantity: "2" }] });
    expect(firstDispatch.dispatchNumber).toBe("DN-001");
    expect(firstDispatch.lines[0].stockMovement.valuationEntry?.valueDelta.toString()).toBe("-200");
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("CONFIRMED");
    const partialReservation = await prisma.stockReservation.findUniqueOrThrow({ where: { salesOrderLineId: confirmedSecond.lines[0].id } });
    expect(partialReservation.fulfilledQuantity.toString()).toBe("2");
    expect(partialReservation.status).toBe("ACTIVE");
    const competingOrder = await createSalesOrder(tenant, { customerId: customer.id, orderNumber: "SO-003", lines: [{ productId: product.id, quantity: "2", unitPrice: "10" }] });
    await expect(confirmSalesOrder(tenant, competingOrder.id, warehouse.id)).rejects.toThrow("Insufficient available stock");
    const finalDispatch = await dispatchSalesOrder(tenant, { salesOrderId: second.id, dispatchNumber: "DN-002", lines: [{ salesOrderLineId: confirmedSecond.lines[0].id, quantity: "2" }] });
    expect(finalDispatch.lines).toHaveLength(1);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("COMPLETED");
    expect((await prisma.stockReservation.findUniqueOrThrow({ where: { salesOrderLineId: confirmedSecond.lines[0].id } })).status).toBe("FULFILLED");
    const endingBalance = await prisma.movingAverageBalance.findUniqueOrThrow({ where: { organizationId_productId_warehouseId: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id } } });
    expect(endingBalance.quantityOnHand.toString()).toBe("1");
    expect(endingBalance.inventoryValue.toString()).toBe("100");
    await expect(dispatchSalesOrder(tenant, { salesOrderId: second.id, dispatchNumber: "DN-003", lines: [{ salesOrderLineId: confirmedSecond.lines[0].id, quantity: "1" }] })).rejects.toThrow("Only confirmed sales orders can be dispatched.");
    const dispatchLine = finalDispatch.lines[0];
    const firstInvoice = await createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-001", dueDate: "2027-01-15", lines: [{ dispatchLineId: dispatchLine.id, quantity: "1", taxRate: "7.5" }] });
    expect(firstInvoice.status).toBe("DRAFT");
    expect(firstInvoice.subtotal.toString()).toBe("10");
    expect(firstInvoice.taxTotal.toString()).toBe("0.75");
    expect(firstInvoice.total.toString()).toBe("10.75");
    const issuedInvoice = await issueSalesInvoice(tenant, firstInvoice.id);
    expect(issuedInvoice.status).toBe("ISSUED");
    expect(issuedInvoice.issuedAt).toBeTruthy();
    await expect(createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-002", lines: [{ dispatchLineId: dispatchLine.id, quantity: "4" }] })).rejects.toThrow("Invoice quantity exceeds dispatched quantity not yet invoiced.");
    const balanceInvoice = await createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-002", lines: [{ dispatchLineId: dispatchLine.id, quantity: "3" }] });
    await issueSalesInvoice(tenant, balanceInvoice.id);
    await expect(createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-003", lines: [{ dispatchLineId: dispatchLine.id, quantity: "0.1" }] })).rejects.toThrow("Invoice quantity exceeds dispatched quantity not yet invoiced.");
    await expect(issueSalesInvoice(tenant, firstInvoice.id)).rejects.toThrow("Only draft invoices can be issued.");
    await expect(createSalesInvoiceDraft({ ...tenant, permissions: new Set([PERMISSIONS.salesManage]) }, { salesOrderId: second.id, invoiceNumber: "INV-004", lines: [{ dispatchLineId: dispatchLine.id, quantity: "1" }] })).rejects.toBeInstanceOf(ForbiddenPermissionError);

    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id } })).toBe(3);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.dispatch.posted" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.order.confirmed" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.order.draft_created", entityId: order.id } })).toBe(1);
    await expect(listSalesOrders({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
});