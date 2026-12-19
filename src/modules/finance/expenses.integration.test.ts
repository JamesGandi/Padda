import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createExpenseDraft, listExpenses, submitExpenseForApproval, recordExpenseReimbursement, listExpensePayments, cancelExpenseDraft, attachExpenseDocument, detachExpenseDocument } from "./expenses";
import { decideApprovalRequest } from "@/modules/approvals/approval-service";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("expense management", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("creates tenant-scoped expense drafts and requires a configured approval workflow", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "expense-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Expense tenant", slug: "expense-" + suffix } });
    const other = await prisma.organization.create({ data: { name: "Other expense tenant", slug: "other-expense-" + suffix } });
    organizationIds.push(organization.id, other.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "expense-test",
      permissions: new Set([PERMISSIONS.expensesRead, PERMISSIONS.expensesManage, PERMISSIONS.approvalsSubmit]),
    };
    const expense = await createExpenseDraft(tenant, {
      expenseNumber: "EXP-001",
      category: "Travel",
      merchant: "Rail operator",
      description: "Client site visit",
      amount: "12500.50",
      currency: "NGN",
      expenseDate: "2026-12-19",
    });
    expect(expense.status).toBe("DRAFT");
    expect(expense.amount.toString()).toBe("12500.5");
    expect(await listExpenses(tenant)).toHaveLength(1);
    expect(await listExpenses({ ...tenant, organizationId: other.id })).toHaveLength(0);
    await expect(createExpenseDraft(tenant, {
      expenseNumber: "EXP-002",
      category: "Travel",
      description: "Invalid zero claim",
      amount: "0",
      expenseDate: "2026-12-19",
    })).rejects.toThrow("greater than zero");
    await expect(listExpenses({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
    await expect(submitExpenseForApproval(tenant, expense.id)).rejects.toThrow("Configure an active EXPENSE approval workflow");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status).toBe("DRAFT");

    const approver = await prisma.user.create({ data: { email: "expense-approver-" + suffix + "@example.invalid" } });
    userIds.push(approver.id);
    const membership = await prisma.membership.create({
      data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() },
    });
    const role = await prisma.role.create({
      data: { organizationId: organization.id, name: "Expense approver " + suffix },
    });
    await prisma.membershipRole.create({
      data: { organizationId: organization.id, membershipId: membership.id, roleId: role.id },
    });
    const expenseAccount = await prisma.chartOfAccount.create({ data: { organizationId: organization.id, code: "6000", name: "Operating expenses", type: "EXPENSE" } });
    await prisma.chartOfAccount.create({ data: { organizationId: organization.id, code: "2400", name: "Employee reimbursements payable", type: "LIABILITY" } });
    await prisma.ledgerAccountMapping.create({ data: { organizationId: organization.id, key: "OPERATING_EXPENSE", accountId: expenseAccount.id } });
    const cashAccount = await prisma.chartOfAccount.create({ data: { organizationId: organization.id, code: "1000", name: "Cash", type: "ASSET" } });
    await prisma.ledgerAccountMapping.create({ data: { organizationId: organization.id, key: "CASH", accountId: cashAccount.id } });
    await prisma.approvalWorkflow.create({
      data: {
        organizationId: organization.id,
        name: "Expense workflow " + suffix,
        subjectType: "EXPENSE",
        steps: { create: [{ stepOrder: 1, name: "Manager review", approverRoleId: role.id }] },
      },
    });
    const request = await submitExpenseForApproval(tenant, expense.id);
    expect(request.subjectType).toBe("EXPENSE");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status).toBe("PENDING_APPROVAL");
    const approverTenant: TenantContext = {
      ...tenant,
      userId: approver.id,
      membershipId: membership.id,
      permissions: new Set([PERMISSIONS.approvalsDecide, PERMISSIONS.expensesManage, PERMISSIONS.expensesRead]),
    };
    const decision = await decideApprovalRequest(approverTenant, request.id, { decision: "APPROVE", comment: "Valid business expense." });
    expect(decision.status).toBe("APPROVED");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status).toBe("APPROVED");
    const expenseJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "EXPENSE_APPROVAL", sourceId: expense.id }, include: { lines: true } });
    expect(expenseJournal.status).toBe("POSTED");
    expect(expenseJournal.lines.reduce((sum, line) => sum + Number(line.debit), 0)).toBe(12500.5);
    expect(expenseJournal.lines.reduce((sum, line) => sum + Number(line.credit), 0)).toBe(12500.5);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, entityType: "Expense", entityId: expense.id } })).toBe(3);
    const payment = await recordExpenseReimbursement(approverTenant, expense.id, { paymentNumber: "PAY-001", paymentMethod: "Bank transfer", amount: "5000", reference: "TRX-123", paidAt: "2026-12-20" });
    expect(payment.amount.toString()).toBe("5000");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status).toBe("APPROVED");
    await expect(recordExpenseReimbursement(approverTenant, expense.id, { paymentNumber: "PAY-OVER", paymentMethod: "Bank transfer", amount: "7501" })).rejects.toThrow("cannot exceed the remaining reimbursement balance");
    const secondPayment = await recordExpenseReimbursement(approverTenant, expense.id, { paymentNumber: "PAY-002", paymentMethod: "Bank transfer", amount: "7500.5", paidAt: "2026-12-21" });
    expect(secondPayment.amount.toString()).toBe("7500.5");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status).toBe("REIMBURSED");
    expect(await listExpensePayments(approverTenant)).toHaveLength(2);
    const reimbursementJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "EXPENSE_REIMBURSEMENT", sourceId: secondPayment.id }, include: { lines: true } });
    expect(reimbursementJournal.status).toBe("POSTED");
    expect(reimbursementJournal.lines.reduce((sum, line) => sum + Number(line.debit), 0)).toBe(7500.5);
    expect(reimbursementJournal.lines.reduce((sum, line) => sum + Number(line.credit), 0)).toBe(7500.5);
    await expect(recordExpenseReimbursement(approverTenant, expense.id, { paymentNumber: "PAY-003", paymentMethod: "Cash", amount: "1" })).rejects.toThrow("Only approved, unpaid expenses");
  });

  it("cancels only draft expenses and retains an audit event", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "expense-cancel-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Expense cancellation tenant", slug: "expense-cancel-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "expense-cancel-test",
      permissions: new Set([PERMISSIONS.expensesManage, PERMISSIONS.expensesRead]),
    };
    const expense = await createExpenseDraft(tenant, {
      expenseNumber: "EXP-CANCEL",
      category: "Office",
      description: "Unused supplies",
      amount: "1500",
      expenseDate: "2026-12-19",
    });
    const cancelled = await cancelExpenseDraft(tenant, expense.id);
    expect(cancelled.status).toBe("CANCELLED");
    expect(await prisma.auditEvent.count({
      where: { organizationId: organization.id, action: "finance.expense.draft_cancelled", entityId: expense.id },
    })).toBe(1);
    await expect(cancelExpenseDraft(tenant, expense.id)).rejects.toThrow("Only an existing draft expense can be cancelled");
  });

  it("attaches only available documents from the same organization and protects submitted evidence", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "expense-doc-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Expense document tenant", slug: "expense-doc-" + suffix } });
    const other = await prisma.organization.create({ data: { name: "Other document tenant", slug: "other-doc-" + suffix } });
    organizationIds.push(organization.id, other.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "expense-document-test",
      permissions: new Set([PERMISSIONS.expensesManage, PERMISSIONS.expensesRead, PERMISSIONS.documentsRead]),
    };
    const expense = await createExpenseDraft(tenant, {
      expenseNumber: "EXP-RECEIPT",
      category: "Travel",
      description: "Taxi to customer",
      amount: "2500",
      expenseDate: "2026-12-19",
    });
    const receipt = await prisma.document.create({
      data: { organizationId: organization.id, uploadedByUserId: user.id, storageKey: "receipt/" + suffix, originalName: "taxi-receipt.pdf", mediaType: "application/pdf", sizeBytes: 2048, status: "AVAILABLE" },
    });
    const foreignReceipt = await prisma.document.create({
      data: { organizationId: other.id, uploadedByUserId: user.id, storageKey: "foreign/" + suffix, originalName: "foreign.pdf", mediaType: "application/pdf", sizeBytes: 2048, status: "AVAILABLE" },
    });
    const link = await attachExpenseDocument(tenant, expense.id, receipt.id);
    expect(link.documentId).toBe(receipt.id);
    expect((await listExpenses(tenant))[0].attachments[0].document.originalName).toBe("taxi-receipt.pdf");
    await expect(attachExpenseDocument(tenant, expense.id, receipt.id)).rejects.toThrow("already attached");
    await expect(attachExpenseDocument(tenant, expense.id, foreignReceipt.id)).rejects.toThrow("Available organization document not found");
    await detachExpenseDocument(tenant, expense.id, receipt.id);
    expect((await listExpenses(tenant))[0].attachments).toHaveLength(0);
    await expect(detachExpenseDocument(tenant, expense.id, receipt.id)).rejects.toThrow("Expense attachment not found");
  });
});
