import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createSalesOrder, listSalesOrders, SalesOrderNumberUnavailableError } from "./sales-orders";
import { cancelSalesOrder, confirmSalesOrder } from "./stock-reservations";
import { dispatchSalesOrder } from "./sales-dispatch";
import { createSalesInvoiceDraft, issueSalesInvoice } from "./sales-invoices";
import { allocateCustomerPayment, recordCustomerPayment, listAccountsReceivable } from "@/modules/finance/accounts-receivable";
import { seedStarterChartOfAccounts } from "@/modules/finance/general-ledger";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("sales order foundation", () => {
  afterAll(async () => {
    for (const id of organizationIds) {
      await prisma.customerPayment.deleteMany({ where: { organizationId: id } }).catch(() => undefined);
      await prisma.salesInvoice.deleteMany({ where: { organizationId: id } }).catch(() => undefined);
      await prisma.salesOrderDispatch.deleteMany({ where: { organizationId: id } }).catch(() => undefined);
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
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "test-membership", permissions: new Set([PERMISSIONS.salesRead, PERMISSIONS.salesManage, PERMISSIONS.stockRead, PERMISSIONS.stockIssue, PERMISSIONS.invoicesRead, PERMISSIONS.invoicesManage, PERMISSIONS.financeRead, PERMISSIONS.financeManage, PERMISSIONS.ledgerManage]) };
    await seedStarterChartOfAccounts(tenant);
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
    const firstDispatchJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SALES_DISPATCH", sourceId: firstDispatch.id }, include: { lines: { include: { account: true } } } });
    expect(firstDispatchJournal.status).toBe("POSTED");
    expect(firstDispatchJournal.lines.find((line) => line.account.code === "5000")?.debit.toString()).toBe("200");
    expect(firstDispatchJournal.lines.find((line) => line.account.code === "1200")?.credit.toString()).toBe("200");
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("CONFIRMED");
    const partialReservation = await prisma.stockReservation.findUniqueOrThrow({ where: { salesOrderLineId: confirmedSecond.lines[0].id } });
    expect(partialReservation.fulfilledQuantity.toString()).toBe("2");
    expect(partialReservation.status).toBe("ACTIVE");
    const competingOrder = await createSalesOrder(tenant, { customerId: customer.id, orderNumber: "SO-003", lines: [{ productId: product.id, quantity: "2", unitPrice: "10" }] });
    await expect(confirmSalesOrder(tenant, competingOrder.id, warehouse.id)).rejects.toThrow("Insufficient available stock");
    const finalDispatch = await dispatchSalesOrder(tenant, { salesOrderId: second.id, dispatchNumber: "DN-002", lines: [{ salesOrderLineId: confirmedSecond.lines[0].id, quantity: "2" }] });
    expect(finalDispatch.lines).toHaveLength(1);
    expect(await prisma.journalEntry.count({ where: { organizationId: organization.id, sourceType: "SALES_DISPATCH", sourceId: finalDispatch.id, status: "POSTED" } })).toBe(1);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("COMPLETED");
    expect((await prisma.stockReservation.findUniqueOrThrow({ where: { salesOrderLineId: confirmedSecond.lines[0].id } })).status).toBe("FULFILLED");
    const endingBalance = await prisma.movingAverageBalance.findUniqueOrThrow({ where: { organizationId_productId_warehouseId: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id } } });
    expect(endingBalance.quantityOnHand.toString()).toBe("1");
    expect(endingBalance.inventoryValue.toString()).toBe("100");
    await expect(dispatchSalesOrder(tenant, { salesOrderId: second.id, dispatchNumber: "DN-003", lines: [{ salesOrderLineId: confirmedSecond.lines[0].id, quantity: "1" }] })).rejects.toThrow("Only confirmed sales orders can be dispatched.");
    const dispatchLine = finalDispatch.lines[0];
    const taxCode = await prisma.taxCode.create({ data: { organizationId: organization.id, code: "VAT-TEST", name: "Test VAT", jurisdiction: "Test jurisdiction", taxType: "VAT" } });
    await prisma.taxRate.create({ data: { organizationId: organization.id, taxCodeId: taxCode.id, rate: "7.5", effectiveFrom: new Date("2020-01-01T00:00:00.000Z") } });
    const firstInvoice = await createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-001", dueDate: "2027-01-15", lines: [{ dispatchLineId: dispatchLine.id, quantity: "1", taxCodeId: taxCode.id }] });
    expect(firstInvoice.status).toBe("DRAFT");
    expect(firstInvoice.subtotal.toString()).toBe("10");
    expect(firstInvoice.taxTotal.toString()).toBe("0.75");
    expect(firstInvoice.total.toString()).toBe("10.75");
    const issuedInvoice = await issueSalesInvoice(tenant, firstInvoice.id);
    expect(issuedInvoice.status).toBe("ISSUED");
    expect(issuedInvoice.issuedAt).toBeTruthy();
    const invoiceJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SALES_INVOICE", sourceId: firstInvoice.id }, include: { lines: { include: { account: true } } } });
    expect(invoiceJournal.status).toBe("POSTED");
    expect(invoiceJournal.lines.find((line) => line.account.code === "1100")?.debit.toString()).toBe("10.75");
    expect(invoiceJournal.lines.find((line) => line.account.code === "4000")?.credit.toString()).toBe("10");
    expect(invoiceJournal.lines.find((line) => line.account.code === "2100")?.credit.toString()).toBe("0.75");
    await expect(createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-002", lines: [{ dispatchLineId: dispatchLine.id, quantity: "2" }] })).rejects.toThrow("Invoice quantity exceeds dispatched quantity not yet invoiced.");
    const balanceInvoice = await createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-002", lines: [{ dispatchLineId: dispatchLine.id, quantity: "1" }] });
    await issueSalesInvoice(tenant, balanceInvoice.id);
    await expect(createSalesInvoiceDraft(tenant, { salesOrderId: second.id, invoiceNumber: "INV-003", lines: [{ dispatchLineId: dispatchLine.id, quantity: "0.1" }] })).rejects.toThrow("Invoice quantity exceeds dispatched quantity not yet invoiced.");
    await expect(issueSalesInvoice(tenant, firstInvoice.id)).rejects.toThrow("Only draft invoices can be issued.");
    await expect(createSalesInvoiceDraft({ ...tenant, permissions: new Set([PERMISSIONS.salesManage]) }, { salesOrderId: second.id, invoiceNumber: "INV-004", lines: [{ dispatchLineId: dispatchLine.id, quantity: "1" }] })).rejects.toBeInstanceOf(ForbiddenPermissionError);
    const firstPayment = await recordCustomerPayment(tenant, { customerId: customer.id, paymentNumber: "RCPT-001", amount: "5", paymentMethod: "BANK_TRANSFER", allocations: [{ invoiceId: firstInvoice.id, amount: "5" }] });
    expect(firstPayment.allocations).toHaveLength(1);
    const firstReceiptJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "CUSTOMER_PAYMENT", sourceId: firstPayment.id }, include: { lines: { include: { account: true } } } });
    expect(firstReceiptJournal.status).toBe("POSTED");
    expect(firstReceiptJournal.lines.find((line) => line.account.code === "1000")?.debit.toString()).toBe("5");
    expect(firstReceiptJournal.lines.find((line) => line.account.code === "1100")?.credit.toString()).toBe("5");
    expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id: firstInvoice.id } })).status).toBe("PARTIALLY_PAID");
    const secondPayment = await recordCustomerPayment(tenant, { customerId: customer.id, paymentNumber: "RCPT-002", amount: "5.75", paymentMethod: "BANK_TRANSFER", allocations: [{ invoiceId: firstInvoice.id, amount: "5.75" }] });
    expect(secondPayment.allocations[0].invoice.status).toBe("PAID");
    const unappliedPayment = await recordCustomerPayment(tenant, { customerId: customer.id, paymentNumber: "RCPT-UNAPPLIED", amount: "4", paymentMethod: "BANK_TRANSFER", allocations: [] });
    const unappliedJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "CUSTOMER_PAYMENT", sourceId: unappliedPayment.id }, include: { lines: { include: { account: true } } } });
    expect(unappliedJournal.lines.find((line) => line.account.code === "2300")?.credit.toString()).toBe("4");
    await expect(allocateCustomerPayment(tenant, { paymentId: unappliedPayment.id, applicationId: "receipt-application-invalid-0001", allocations: [{ invoiceId: balanceInvoice.id, amount: "4.01" }] })).rejects.toThrow("unapplied receipt balance");
    await allocateCustomerPayment(tenant, { paymentId: unappliedPayment.id, applicationId: "receipt-application-first-0001", allocations: [{ invoiceId: balanceInvoice.id, amount: "2" }] });
    await allocateCustomerPayment(tenant, { paymentId: unappliedPayment.id, applicationId: "receipt-application-first-0001", allocations: [{ invoiceId: balanceInvoice.id, amount: "2" }] });
    const appliedPayment = await allocateCustomerPayment(tenant, { paymentId: unappliedPayment.id, applicationId: "receipt-application-second-0001", allocations: [{ invoiceId: balanceInvoice.id, amount: "2" }] });
    expect(appliedPayment.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0)).toBe(4);
    const applicationJournals = await prisma.journalEntry.findMany({ where: { organizationId: organization.id, sourceType: "CUSTOMER_PAYMENT_ALLOCATION" }, include: { lines: { include: { account: true } } } });
    expect(applicationJournals).toHaveLength(2);
    expect(applicationJournals.every((journal) => journal.status === "POSTED")).toBe(true);
    const advanceDebits = applicationJournals.flatMap((journal) => journal.lines).filter((line) => line.account.code === "2300").reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0));
    const receivableCredits = applicationJournals.flatMap((journal) => journal.lines).filter((line) => line.account.code === "1100").reduce((sum, line) => sum.plus(line.credit), new Prisma.Decimal(0));
    expect(advanceDebits.toString()).toBe("4");
    expect(receivableCredits.toString()).toBe("4");
    await expect(recordCustomerPayment(tenant, { customerId: customer.id, paymentNumber: "RCPT-003", amount: "1", paymentMethod: "CASH", allocations: [{ invoiceId: firstInvoice.id, amount: "0.01" }] })).rejects.toThrow("Only issued or partially paid invoices can receive payments.");
    const receivables = await listAccountsReceivable(tenant);
    expect(receivables.find((invoice) => invoice.id === firstInvoice.id)?.outstandingAmount.toString()).toBe("0");
    expect(receivables.find((invoice) => invoice.id === firstInvoice.id)?.bucket).toBe("SETTLED");
    expect(receivables.find((invoice) => invoice.id === balanceInvoice.id)?.outstandingAmount.toString()).toBe("6");
    expect(receivables.find((invoice) => invoice.id === balanceInvoice.id)?.bucket).toBe("CURRENT");
    expect(receivables.find((invoice) => invoice.id === balanceInvoice.id)?.daysPastDue).toBe(0);
    await expect(recordCustomerPayment({ ...tenant, permissions: new Set([PERMISSIONS.financeRead]) }, { customerId: customer.id, paymentNumber: "RCPT-004", amount: "1", paymentMethod: "CASH", allocations: [] })).rejects.toBeInstanceOf(ForbiddenPermissionError);


    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id } })).toBe(3);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.dispatch.posted" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.order.confirmed" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "sales.order.draft_created", entityId: order.id } })).toBe(1);
    await expect(listSalesOrders({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });

  it("consumes FIFO layers by receipt movement date during sales dispatch", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "fifo-dispatch-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "FIFO dispatch tenant", slug: "fifo-dispatch-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug,
      userId: user.id, membershipId: "test-membership",
      permissions: new Set([PERMISSIONS.salesRead, PERMISSIONS.salesManage, PERMISSIONS.stockRead, PERMISSIONS.stockIssue, PERMISSIONS.invoicesRead, PERMISSIONS.invoicesManage, PERMISSIONS.financeRead, PERMISSIONS.financeManage, PERMISSIONS.ledgerManage]),
    };
    await seedStarterChartOfAccounts(tenant);
    const customer = await prisma.customer.create({ data: { organizationId: organization.id, code: "FIFO-CUS", name: "FIFO Customer" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: "FIFO-SKU", name: "FIFO Product", costingMethod: "FIFO" } });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "FIFO-WH", name: "FIFO Warehouse" } });
    const later = await prisma.stockMovement.create({ data: {
      organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, type: "RECEIPT",
      quantity: "5", unitCost: "20", reference: "FIFO-LATER", occurredAt: new Date("2026-02-01T00:00:00.000Z"),
    } });
    await prisma.inventoryCostLayer.create({ data: {
      organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, sourceMovementId: later.id,
      originalQuantity: "5", remainingQuantity: "5", unitCost: "20",
    } });
    const earlier = await prisma.stockMovement.create({ data: {
      organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, type: "RECEIPT",
      quantity: "5", unitCost: "10", reference: "FIFO-EARLIER", occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    } });
    await prisma.inventoryCostLayer.create({ data: {
      organizationId: organization.id, productId: product.id, warehouseId: warehouse.id, sourceMovementId: earlier.id,
      originalQuantity: "5", remainingQuantity: "5", unitCost: "10",
    } });
    const order = await createSalesOrder(tenant, {
      customerId: customer.id, orderNumber: "FIFO-SO-001",
      lines: [{ productId: product.id, quantity: "5", unitPrice: "30" }],
    });
    const confirmed = await confirmSalesOrder(tenant, order.id, warehouse.id);
    const dispatch = await dispatchSalesOrder(tenant, {
      salesOrderId: order.id, dispatchNumber: "FIFO-DN-001",
      lines: [{ salesOrderLineId: confirmed.lines[0].id, quantity: "5" }],
    });
    const allocation = await prisma.inventoryCostAllocation.findFirstOrThrow({
      where: { organizationId: organization.id, valuationEntryId: dispatch.lines[0].stockMovement.valuationEntry!.id },
      include: { costLayer: { include: { sourceMovement: true } } },
    });
    expect(allocation.unitCost.toString()).toBe("10");
    expect(allocation.costLayer.sourceMovement.reference).toBe("FIFO-EARLIER");
    expect(dispatch.lines[0].stockMovement.valuationEntry?.valueDelta.toString()).toBe("-50");
  });
});
