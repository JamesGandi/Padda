import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { postOperationalJournal } from "@/modules/finance/general-ledger";

export type CreateExpenseInput = {
  expenseNumber: string;
  category: string;
  merchant?: string;
  description: string;
  amount: string;
  currency?: string;
  expenseDate: string;
};

function text(value: string, label: string, max: number) {
  const result = value.trim();
  if (!result || result.length > max) throw new Error(label + " must contain between 1 and " + max + " characters.");
  return result;
}

function parseAmount(value: string) {
  let amount: Prisma.Decimal;
  try { amount = new Prisma.Decimal(value); } catch { throw new Error("Expense amount must be a valid number."); }
  if (!amount.isFinite() || !amount.gt(0) || amount.decimalPlaces() > 4) {
    throw new Error("Expense amount must be greater than zero with no more than four decimal places.");
  }
  return amount;
}

export async function createExpenseDraft(tenant: TenantContext, input: CreateExpenseInput) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  const expenseNumber = text(input.expenseNumber, "Expense number", 64).toUpperCase();
  const category = text(input.category, "Category", 80);
  const description = text(input.description, "Description", 500);
  const merchant = input.merchant?.trim() || null;
  if (merchant && merchant.length > 160) throw new Error("Merchant must be at most 160 characters.");
  const currency = (input.currency || "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO currency code.");
  const expenseDate = new Date(input.expenseDate);
  if (!Number.isFinite(expenseDate.getTime())) throw new Error("Expense date is invalid.");
  try {
    return await prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          organizationId: tenant.organizationId,
          expenseNumber,
          category,
          merchant,
          description,
          amount: parseAmount(input.amount),
          currency,
          expenseDate,
          createdByUserId: tenant.userId,
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.expense.draft_created",
          entityType: "Expense",
          entityId: expense.id,
          metadata: { expenseNumber, category, currency, amount: expense.amount.toString() },
        },
      });
      return expense;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error("An expense with this number already exists.");
    }
    throw error;
  }
}

export async function listExpenses(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.expensesRead);
  return prisma.expense.findMany({
    where: { organizationId: tenant.organizationId },
    include: { createdBy: { select: { id: true, name: true, email: true } }, attachments: { include: { document: { select: { id: true, originalName: true, mediaType: true, sizeBytes: true, status: true } } }, orderBy: { createdAt: "asc" } } },
    orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
}

export async function submitExpenseForApproval(tenant: TenantContext, expenseId: string) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  assertPermission(tenant, PERMISSIONS.approvalsSubmit);
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findFirst({
      where: { id: expenseId, organizationId: tenant.organizationId },
    });
    if (!expense) throw new Error("Expense not found.");
    if (expense.status !== "DRAFT") throw new Error("Only draft expenses can be submitted.");
    const workflow = await tx.approvalWorkflow.findFirst({
      where: { organizationId: tenant.organizationId, subjectType: "EXPENSE", isActive: true },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });
    if (!workflow || workflow.steps.length === 0) throw new Error("Configure an active EXPENSE approval workflow first.");
    const changed = await tx.expense.updateMany({
      where: { id: expense.id, organizationId: tenant.organizationId, status: "DRAFT" },
      data: { status: "PENDING_APPROVAL" },
    });
    if (changed.count !== 1) throw new Error("Expense was changed by another request. Refresh and retry.");
    // Approval request and expense transition are atomic; use the same transaction.
    const request = await tx.approvalRequest.create({
      data: {
        organizationId: tenant.organizationId,
        workflowId: workflow.id,
        requestedByUserId: tenant.userId,
        subjectType: "EXPENSE",
        subjectId: expense.id,
        title: expense.expenseNumber + " — " + expense.description,
        currentStepOrder: workflow.steps[0].stepOrder,
      },
    });
    const { notifyApprovalStepAssignees } = await import("@/modules/approvals/approval-service");
    await notifyApprovalStepAssignees(tx, tenant.organizationId, workflow.steps[0], "Expense approval required", "Review expense " + expense.expenseNumber + ".");
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "finance.expense.submitted",
        entityType: "Expense",
        entityId: expense.id,
        metadata: { approvalRequestId: request.id, workflowId: workflow.id },
      },
    });
    return request;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}


export type RecordExpenseReimbursementInput = {
  paymentNumber: string;
  paymentMethod: string;
  reference?: string;
  paidAt?: string;
  amount: string;
};

/** Pays an approved claim in full and clears the reimbursement liability atomically. */
export async function recordExpenseReimbursement(
  tenant: TenantContext,
  expenseId: string,
  input: RecordExpenseReimbursementInput,
) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  const paymentNumber = text(input.paymentNumber, "Payment number", 64).toUpperCase();
  const paymentMethod = text(input.paymentMethod, "Payment method", 40);
  const requestedAmount = parseAmount(input.amount);
  const reference = input.reference?.trim() || null;
  if (reference && reference.length > 120) throw new Error("Payment reference must be at most 120 characters.");
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (!Number.isFinite(paidAt.getTime())) throw new Error("Payment date is invalid.");

  try {
    return await prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findFirst({
        where: { id: expenseId, organizationId: tenant.organizationId, status: "APPROVED" },
      });
      if (!expense) throw new Error("Only approved, unpaid expenses can be reimbursed.");
      const alreadyPaid = await tx.expensePayment.aggregate({ where: { organizationId: tenant.organizationId, expenseId: expense.id }, _sum: { amount: true } });
      const paidBefore = alreadyPaid._sum.amount ?? new Prisma.Decimal(0);
      const remaining = expense.amount.sub(paidBefore);
      if (requestedAmount.lte(0)) throw new Error("Payment amount must be greater than zero.");
      if (requestedAmount.gt(remaining)) throw new Error("Payment amount cannot exceed the remaining reimbursement balance.");
      const payment = await tx.expensePayment.create({
        data: {
          organizationId: tenant.organizationId,
          expenseId: expense.id,
          paymentNumber,
          amount: requestedAmount,
          currency: expense.currency,
          paymentMethod,
          reference,
          paidAt,
          paidByUserId: tenant.userId,
        },
      });
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("ER-" + payment.id).slice(0, 64),
        sourceType: "EXPENSE_REIMBURSEMENT",
        sourceId: payment.id,
        description: "Reimbursement " + payment.paymentNumber + " for " + expense.expenseNumber,
        postingDate: paidAt,
        currency: expense.currency,
        lines: [
          { accountCode: "2400", debit: requestedAmount, description: "Clear employee reimbursement payable" },
          { accountCode: "1000", mappingKey: "CASH", credit: requestedAmount, description: "Reimbursement payment" },
        ],
      });
      const totalPaid = paidBefore.add(requestedAmount);
      if (totalPaid.equals(expense.amount)) {
        const changed = await tx.expense.updateMany({ where: { id: expense.id, organizationId: tenant.organizationId, status: "APPROVED" }, data: { status: "REIMBURSED" } });
        if (changed.count !== 1) throw new Error("Expense status changed while reimbursement was being recorded.");
      }
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.expense.reimbursed",
          entityType: "Expense",
          entityId: expense.id,
          metadata: { paymentId: payment.id, paymentNumber, amount: requestedAmount.toString(), totalPaid: totalPaid.toString(), remaining: expense.amount.sub(totalPaid).toString(), currency: expense.currency },
        },
      });
      return payment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error("This expense has already been reimbursed or the payment number is already in use.");
    }
    throw error;
  }
}

export async function listExpensePayments(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.expensesRead);
  return prisma.expensePayment.findMany({
    where: { organizationId: tenant.organizationId },
    include: { expense: { select: { id: true, expenseNumber: true, description: true } }, paidBy: { select: { id: true, name: true, email: true } } },
    orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
}


/** Cancels an unsubmitted draft without deleting its audit trail. */
export async function cancelExpenseDraft(tenant: TenantContext, expenseId: string) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  const id = expenseId.trim();
  if (!id) throw new Error("An expense ID is required.");
  return prisma.$transaction(async (tx) => {
    const changed = await tx.expense.updateMany({
      where: { id, organizationId: tenant.organizationId, status: "DRAFT" },
      data: { status: "CANCELLED" },
    });
    if (changed.count !== 1) throw new Error("Only an existing draft expense can be cancelled.");
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "finance.expense.draft_cancelled",
        entityType: "Expense",
        entityId: id,
      },
    });
    return tx.expense.findFirstOrThrow({ where: { id, organizationId: tenant.organizationId } });
  });
}


/** Attach an already-available document owned by this organization to a claim. */
export async function attachExpenseDocument(tenant: TenantContext, expenseId: string, documentId: string) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  assertPermission(tenant, PERMISSIONS.documentsRead);
  const id = expenseId.trim();
  const fileId = documentId.trim();
  if (!id || !fileId) throw new Error("An expense and document are required.");
  try {
    return await prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findFirst({
        where: { id, organizationId: tenant.organizationId, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED"] } },
        select: { id: true, expenseNumber: true },
      });
      if (!expense) throw new Error("Expense not found or no longer accepts attachments.");
      const document = await tx.document.findFirst({
        where: { id: fileId, organizationId: tenant.organizationId, status: "AVAILABLE" },
        select: { id: true, originalName: true },
      });
      if (!document) throw new Error("Available organization document not found.");
      const link = await tx.expenseDocument.create({
        data: { organizationId: tenant.organizationId, expenseId: expense.id, documentId: document.id, attachedByUserId: tenant.userId },
      });
      await tx.auditEvent.create({
        data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.expense.document_attached", entityType: "Expense", entityId: expense.id, metadata: { documentId: document.id, originalName: document.originalName } },
      });
      return link;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("This document is already attached to the expense.");
    throw error;
  }
}

/** Detach is restricted to drafts; submitted evidence remains part of the claim record. */
export async function detachExpenseDocument(tenant: TenantContext, expenseId: string, documentId: string) {
  assertPermission(tenant, PERMISSIONS.expensesManage);
  const id = expenseId.trim(), fileId = documentId.trim();
  if (!id || !fileId) throw new Error("An expense and document are required.");
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findFirst({ where: { id, organizationId: tenant.organizationId }, select: { id: true, status: true } });
    if (!expense || expense.status !== "DRAFT") throw new Error("Attachments can only be removed from draft expenses.");
    const link = await tx.expenseDocument.findFirst({ where: { organizationId: tenant.organizationId, expenseId: id, documentId: fileId }, include: { document: { select: { originalName: true } } } });
    if (!link) throw new Error("Expense attachment not found.");
    await tx.expenseDocument.delete({ where: { id: link.id } });
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.expense.document_detached", entityType: "Expense", entityId: id, metadata: { documentId: fileId, originalName: link.document.originalName } },
    });
  });
}


export async function listAvailableExpenseDocuments(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.documentsRead);
  return prisma.document.findMany({
    where: { organizationId: tenant.organizationId, status: "AVAILABLE" },
    select: { id: true, originalName: true, mediaType: true, sizeBytes: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}
