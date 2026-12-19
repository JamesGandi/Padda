import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { notifyApprovalStepAssignees } from "@/modules/approvals/approval-service";

export type PurchaseOrderLineInput = { productId?: string; description?: string; quantity: string; unitCost: string };
export type CreatePurchaseOrderInput = { supplierId: string; orderNumber: string; notes?: string; lines: PurchaseOrderLineInput[] };

export class PurchaseOrderNumberUnavailableError extends Error {
  constructor() { super("A purchase order with this number already exists in the organization."); this.name = "PurchaseOrderNumberUnavailableError"; }
}

function decimal(value: string, label: string, allowZero: boolean) {
  let result: Prisma.Decimal;
  try { result = new Prisma.Decimal(value); } catch { throw new Error(`${label} must be a valid decimal.`); }
  if (!result.isFinite() || (allowZero ? result.lt(0) : result.lte(0))) throw new Error(`${label} must be ${allowZero ? "non-negative" : "positive"}.`);
  return result;
}

/** Creates a draft purchasing document; no stock or financial ledger is posted. */
export async function createPurchaseOrder(tenant: TenantContext, input: CreatePurchaseOrderInput) {
  assertPermission(tenant, PERMISSIONS.procurementManage);
  const orderNumber = input.orderNumber.trim().toUpperCase();
  if (!orderNumber || orderNumber.length > 64) throw new Error("Order number must contain between 1 and 64 characters.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("A purchase order must contain between 1 and 100 lines.");
  const normalizedLines = input.lines.map((line) => ({
    productId: line.productId?.trim() || null,
    description: line.description?.trim() || "",
    quantity: decimal(line.quantity, "Quantity", false),
    unitCost: decimal(line.unitCost, "Unit cost", true),
  }));
  const productIds = Array.from(new Set(normalizedLines.flatMap((line) => line.productId ? [line.productId] : [])));
  try {
    return await prisma.$transaction(async (tx) => {
      const [supplier, organization, products] = await Promise.all([
        tx.supplier.findFirst({ where: { id: input.supplierId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } }),
        tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
        tx.product.findMany({ where: { id: { in: productIds }, organizationId: tenant.organizationId, isActive: true }, select: { id: true, name: true } }),
      ]);
      if (!supplier) throw new Error("Active supplier not found in this organization.");
      if (!organization) throw new Error("Organization not found.");
      if (products.length !== productIds.length) throw new Error("One or more products are unavailable in this organization.");
      const productNames = new Map(products.map((product) => [product.id, product.name]));
      const lines = normalizedLines.map((line, index) => {
        const description = line.description || (line.productId ? productNames.get(line.productId) : "") || "";
        if (!description || description.length > 240) throw new Error("Each order line needs a description of at most 240 characters.");
        return { organizationId: tenant.organizationId, lineNumber: index + 1, productId: line.productId, description, quantity: line.quantity, unitCost: line.unitCost, lineTotal: line.quantity.mul(line.unitCost) };
      });
      const subtotal = lines.reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0));
      const order = await tx.purchaseOrder.create({ data: { organizationId: tenant.organizationId, supplierId: supplier.id, orderNumber, currency: organization.currency, notes: input.notes?.trim() || null, subtotal, total: subtotal } });
      await tx.purchaseOrderLine.createMany({ data: lines.map((line) => ({ ...line, purchaseOrderId: order.id })) });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "procurement.order.draft_created", entityType: "PurchaseOrder", entityId: order.id, metadata: { orderNumber: order.orderNumber, supplierId: supplier.id, lineCount: lines.length, total: subtotal.toString(), currency: organization.currency } } });
      return tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: { supplier: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" } } } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new PurchaseOrderNumberUnavailableError();
    throw error;
  }
}

export async function listPurchaseOrders(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.procurementRead);
  return prisma.purchaseOrder.findMany({
    where: { organizationId: tenant.organizationId },
    include: { supplier: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" } } },
    orderBy: [{ createdAt: "desc" }, { orderNumber: "asc" }], take: 100,
  });
}

export type PurchaseOrderDecision = "cancel";

/** Moves a draft into an explicit controlled state; this does not receive stock or post liabilities. */
export async function decidePurchaseOrder(tenant: TenantContext, purchaseOrderId: string, decision: PurchaseOrderDecision) {
  assertPermission(tenant, PERMISSIONS.procurementManage);
  if (!purchaseOrderId.trim()) throw new Error("Purchase order is required.");
  const nextStatus = "CANCELLED";
  const action = "procurement.order.cancelled";
  return prisma.$transaction(async (tx) => {
    const changed = await tx.purchaseOrder.updateMany({
      where: { id: purchaseOrderId, organizationId: tenant.organizationId, status: "DRAFT" },
      data: { status: nextStatus },
    });
    if (changed.count !== 1) throw new Error("Only a draft purchase order in this organization can be cancelled.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action, entityType: "PurchaseOrder", entityId: purchaseOrderId, metadata: { from: "DRAFT", to: nextStatus } } });
    return tx.purchaseOrder.findFirstOrThrow({ where: { id: purchaseOrderId, organizationId: tenant.organizationId }, include: { supplier: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" } } } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}


/** Submits a draft purchase order to the organisation's active sequential approval workflow. */
export async function submitPurchaseOrderForApproval(tenant: TenantContext, purchaseOrderId: string) {
  assertPermission(tenant, PERMISSIONS.procurementManage);
  assertPermission(tenant, PERMISSIONS.approvalsSubmit);
  if (!purchaseOrderId.trim()) throw new Error("Purchase order is required.");
  return prisma.$transaction(async (tx) => {
    const order = await tx.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, organizationId: tenant.organizationId, status: "DRAFT" },
      include: { supplier: { select: { name: true } } },
    });
    if (!order) throw new Error("Only a draft purchase order in this organization can be submitted.");
    const workflow = await tx.approvalWorkflow.findFirst({
      where: { organizationId: tenant.organizationId, subjectType: "PURCHASE_ORDER", isActive: true },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
      orderBy: { createdAt: "asc" },
    });
    if (!workflow || workflow.steps.length === 0) throw new Error("No active purchase order approval workflow is configured.");
    const changed = await tx.purchaseOrder.updateMany({
      where: { id: order.id, organizationId: tenant.organizationId, status: "DRAFT" },
      data: { status: "PENDING_APPROVAL" },
    });
    if (changed.count !== 1) throw new Error("Purchase order is no longer a draft.");
    const request = await tx.approvalRequest.create({
      data: {
        organizationId: tenant.organizationId,
        workflowId: workflow.id,
        requestedByUserId: tenant.userId,
        subjectType: "PURCHASE_ORDER",
        subjectId: order.id,
        title: `Purchase order ${order.orderNumber} · ${order.supplier.name}`,
        currentStepOrder: workflow.steps[0].stepOrder,
      },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "procurement.order.submitted_for_approval",
        entityType: "PurchaseOrder",
        entityId: order.id,
        metadata: { approvalRequestId: request.id, workflowId: workflow.id },
      },
    });
    await notifyApprovalStepAssignees(
      tx,
      tenant.organizationId,
      workflow.steps[0],
      "Purchase order approval required",
      `Your review is required for purchase order ${order.orderNumber}.`,
    );
    return tx.purchaseOrder.findFirstOrThrow({
      where: { id: order.id, organizationId: tenant.organizationId },
      include: { supplier: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" } } },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
