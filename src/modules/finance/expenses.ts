import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { submitApprovalRequest } from "@/modules/approvals/approval-service";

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
    include: { createdBy: { select: { id: true, name: true, email: true } } },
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
