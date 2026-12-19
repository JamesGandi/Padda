import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createPurchaseOrder, decidePurchaseOrder, listPurchaseOrders, PurchaseOrderNumberUnavailableError, submitPurchaseOrderForApproval } from "./purchase-orders";
import { createApprovalWorkflow, decideApprovalRequest } from "@/modules/approvals/approval-service";
import { receivePurchaseOrder } from "./goods-receipts";
import { seedStarterChartOfAccounts } from "@/modules/finance/general-ledger";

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
    const [user, approver] = await Promise.all([
      prisma.user.create({ data: { email: `procurement-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `procurement-approver-${suffix}@example.invalid` } }),
    ]);
    userIds.push(user.id, approver.id);
    const organization = await prisma.organization.create({ data: { name: "Procurement tenant", slug: `procurement-${suffix}` } });
    const other = await prisma.organization.create({ data: { name: "Other procurement tenant", slug: `other-procurement-${suffix}` } });
    organizationIds.push(organization.id, other.id);
    const approverMembership = await prisma.membership.create({ data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() } });
    const supplier = await prisma.supplier.create({ data: { organizationId: organization.id, code: "SUP-1", name: "Northern Mills" } });
    const foreignSupplier = await prisma.supplier.create({ data: { organizationId: other.id, code: "SUP-1", name: "Foreign Supplier" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: "FLOUR-1", name: "Flour 25kg" } });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "MAIN", name: "Main warehouse" } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "test-membership", permissions: new Set([PERMISSIONS.procurementRead, PERMISSIONS.procurementManage, PERMISSIONS.stockReceive, PERMISSIONS.ledgerManage, PERMISSIONS.approvalsManage, PERMISSIONS.approvalsSubmit]) };
    await seedStarterChartOfAccounts(tenant);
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
    const workflow = await createApprovalWorkflow(tenant, { name: "Purchase approvals", subjectType: "PURCHASE_ORDER", steps: [{ name: "Finance review", approverMembershipId: approverMembership.id }] });
    const pendingOrder = await submitPurchaseOrderForApproval(tenant, order.id);
    expect(pendingOrder.status).toBe("PENDING_APPROVAL");
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: approver.id, type: "approvals.action_required" } })).toBe(1);
    const request = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectId: order.id, workflowId: workflow.id } });
    const approverTenant: TenantContext = { ...tenant, userId: approver.id, membershipId: approverMembership.id, permissions: new Set([PERMISSIONS.approvalsDecide]) };
    const approvedRequest = await decideApprovalRequest(approverTenant, request.id, { decision: "APPROVE" });
    expect(approvedRequest.status).toBe("APPROVED");
    const approved = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: order.id, organizationId: organization.id } });
    expect(approved.status).toBe("APPROVED");
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: user.id, type: "approvals.completed" } })).toBe(1);
    await expect(decidePurchaseOrder(tenant, order.id, "cancel")).rejects.toThrow("Only a draft purchase order");
    const cancellable = await createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "PO-003", lines: [{ description: "Packaging", quantity: "2", unitCost: "100" }] });
    const cancelled = await decidePurchaseOrder(tenant, cancellable.id, "cancel");
    expect(cancelled.status).toBe("CANCELLED");
    await expect(decidePurchaseOrder({ ...tenant, permissions: new Set() }, cancellable.id, "cancel")).rejects.toBeInstanceOf(ForbiddenPermissionError);
    await expect(decidePurchaseOrder({ ...tenant, organizationId: other.id }, approved.id, "cancel")).rejects.toThrow("Only a draft purchase order");
    const firstReceipt = await receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-001", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "2" }] });
    expect(firstReceipt.lines).toHaveLength(1);
    const receiptJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "GOODS_RECEIPT", sourceId: firstReceipt.id }, include: { lines: { include: { account: true } } } });
    expect(receiptJournal.status).toBe("POSTED");
    expect(receiptJournal.lines.find((line) => line.account.code === "1200")?.debit.toString()).toBe("17000.5");
    expect(receiptJournal.lines.find((line) => line.account.code === "2200")?.credit.toString()).toBe("17000.5");
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("PARTIALLY_RECEIVED");
    await expect(receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-001", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "1" }] })).rejects.toThrow();
    const secondReceipt = await receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-002", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "2" }] });
    expect(secondReceipt.lines).toHaveLength(1);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("RECEIVED");
    await expect(receivePurchaseOrder(tenant, { purchaseOrderId: approved.id, receiptNumber: "GRN-003", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "0.1" }] })).rejects.toThrow("Only approved purchase orders");
    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id, reference: { startsWith: "PO-RECEIPT-" } } })).toBe(2);
    expect(await prisma.inventoryValuationEntry.count({ where: { organizationId: organization.id } })).toBe(2);
    const balance = await prisma.movingAverageBalance.findUniqueOrThrow({ where: { organizationId_productId_warehouseId: { organizationId: organization.id, productId: product.id, warehouseId: warehouse.id } } });
    expect(balance.quantityOnHand.toString()).toBe("4");
    const fifoProduct = await prisma.product.create({ data: { organizationId: organization.id, sku: "RICE-FIFO", name: "Rice 10kg", costingMethod: "FIFO" } });
    const fifoOrder = await createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "PO-FIFO", lines: [{ productId: fifoProduct.id, quantity: "3", unitCost: "200" }] });
    const fifoPending = await submitPurchaseOrderForApproval(tenant, fifoOrder.id);
    expect(fifoPending.status).toBe("PENDING_APPROVAL");
    const fifoRequest = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectId: fifoOrder.id } });
    await decideApprovalRequest(approverTenant, fifoRequest.id, { decision: "APPROVE" });
    await receivePurchaseOrder(tenant, { purchaseOrderId: fifoOrder.id, receiptNumber: "GRN-FIFO", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: fifoOrder.lines[0].id, quantity: "3" }] });
    const fifoLayer = await prisma.inventoryCostLayer.findFirstOrThrow({ where: { organizationId: organization.id, productId: fifoProduct.id, warehouseId: warehouse.id } });
    expect(fifoLayer.remainingQuantity.toString()).toBe("3");
    expect(fifoLayer.unitCost.toString()).toBe("200");
    const fifoReceiptJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "GOODS_RECEIPT", sourceId: (await prisma.purchaseOrderReceipt.findFirstOrThrow({ where: { organizationId: organization.id, receiptNumber: "GRN-FIFO" } })).id }, include: { lines: { include: { account: true } } } });
    expect(fifoReceiptJournal.lines.find((line) => line.account.code === "1200")?.debit.toString()).toBe("600");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.receipt.posted" } })).toBe(3);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.order.approved", entityId: order.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "procurement.order.cancelled", entityId: cancellable.id } })).toBe(1);
    await expect(listPurchaseOrders({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
  it("keeps drafts unchanged without an approval workflow and blocks rejected orders from receipt", async () => {
    const suffix = randomUUID();
    const [requester, approver] = await Promise.all([
      prisma.user.create({ data: { email: `procurement-guard-requester-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `procurement-guard-approver-${suffix}@example.invalid` } }),
    ]);
    userIds.push(requester.id, approver.id);
    const organization = await prisma.organization.create({ data: { name: "Procurement guard tenant", slug: `procurement-guard-${suffix}` } });
    organizationIds.push(organization.id);
    const approverMembership = await prisma.membership.create({ data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() } });
    const supplier = await prisma.supplier.create({ data: { organizationId: organization.id, code: "SUP-GUARD", name: "Guard Supplier" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: `GUARD-${suffix}`, name: "Guard item" } });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "GUARD", name: "Guard warehouse" } });
    const tenant: TenantContext = {
      organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug,
      userId: requester.id, membershipId: "guard-requester",
      permissions: new Set([PERMISSIONS.procurementManage, PERMISSIONS.procurementRead, PERMISSIONS.approvalsManage, PERMISSIONS.approvalsSubmit, PERMISSIONS.stockReceive]),
    };
    const order = await createPurchaseOrder(tenant, {
      supplierId: supplier.id, orderNumber: "PO-GUARD",
      lines: [{ productId: product.id, quantity: "1", unitCost: "250" }],
    });
    await expect(submitPurchaseOrderForApproval(tenant, order.id)).rejects.toThrow("No active purchase order approval workflow is configured.");
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DRAFT");
    expect(await prisma.approvalRequest.count({ where: { organizationId: organization.id, subjectId: order.id } })).toBe(0);

    await createApprovalWorkflow(tenant, {
      name: "Guard purchase approval", subjectType: "PURCHASE_ORDER",
      steps: [{ name: "Finance review", approverMembershipId: approverMembership.id }],
    });
    await submitPurchaseOrderForApproval(tenant, order.id);
    const request = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectId: order.id } });
    const approverTenant: TenantContext = {
      ...tenant, userId: approver.id, membershipId: approverMembership.id,
      permissions: new Set([PERMISSIONS.approvalsDecide]),
    };
    const rejected = await decideApprovalRequest(approverTenant, request.id, { decision: "REJECT", comment: "Please revise the quantities." });
    expect(rejected.status).toBe("REJECTED");
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REJECTED");
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: requester.id, type: "approvals.rejected" } })).toBe(1);
    const orderLine = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: order.id } });
    await expect(receivePurchaseOrder(tenant, {
      purchaseOrderId: order.id, receiptNumber: "GRN-REJECTED", warehouseId: warehouse.id,
      lines: [{ purchaseOrderLineId: orderLine.id, quantity: "1" }],
    })).rejects.toThrow("Only approved purchase orders");
    expect(await prisma.stockMovement.count({ where: { organizationId: organization.id } })).toBe(0);
  });

});