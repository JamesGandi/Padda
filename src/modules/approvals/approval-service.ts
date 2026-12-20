import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { postOperationalJournal } from "@/modules/finance/general-ledger";

export type ApprovalStepInput = {
  name: string;
  approverRoleId?: string;
  approverMembershipId?: string;
};

export type CreateApprovalWorkflowInput = {
  name: string;
  subjectType: string;
  steps: ApprovalStepInput[];
};

function normalizeText(value: string, label: string, max: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new Error(`${label} must contain between 1 and ${max} characters.`);
  return normalized;
}

function normalizeSteps(steps: ApprovalStepInput[]) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 20) {
    throw new Error("An approval workflow must contain between 1 and 20 steps.");
  }
  return steps.map((step, index) => {
    const approverRoleId = step.approverRoleId?.trim() || null;
    const approverMembershipId = step.approverMembershipId?.trim() || null;
    if (Boolean(approverRoleId) === Boolean(approverMembershipId)) {
      throw new Error("Each approval step must target exactly one role or one member.");
    }
    return {
      stepOrder: index + 1,
      name: normalizeText(step.name, "Step name", 100),
      approverRoleId,
      approverMembershipId,
    };
  });
}

async function assertStepTargetsBelongToTenant(
  tx: Prisma.TransactionClient,
  organizationId: string,
  steps: ReturnType<typeof normalizeSteps>,
) {
  const roleIds = [...new Set(steps.flatMap((step) => step.approverRoleId ? [step.approverRoleId] : []))];
  const membershipIds = [...new Set(steps.flatMap((step) => step.approverMembershipId ? [step.approverMembershipId] : []))];
  const [roles, memberships] = await Promise.all([
    roleIds.length ? tx.role.findMany({ where: { organizationId, id: { in: roleIds } }, select: { id: true } }) : [],
    membershipIds.length ? tx.membership.findMany({ where: { organizationId, id: { in: membershipIds }, status: "ACTIVE" }, select: { id: true } }) : [],
  ]);
  if (roles.length !== roleIds.length) throw new Error("An approval role is not part of this organization.");
  if (memberships.length !== membershipIds.length) throw new Error("An approval assignee must be an active member of this organization.");
}

export async function notifyApprovalStepAssignees(
  tx: Prisma.TransactionClient,
  organizationId: string,
  step: { approverMembershipId: string | null; approverRoleId: string | null },
  title: string,
  body: string,
) {
  const memberships = await tx.membership.findMany({
    where: {
      organizationId,
      status: "ACTIVE",
      ...(step.approverMembershipId
        ? { id: step.approverMembershipId }
        : { roles: { some: { roleId: step.approverRoleId! } } }),
    },
    select: { userId: true },
  });
  const recipientUserIds = [...new Set(memberships.map((membership) => membership.userId))];
  if (recipientUserIds.length) {
    await tx.notification.createMany({
      data: recipientUserIds.map((recipientUserId) => ({
        organizationId,
        recipientUserId,
        type: "approvals.action_required",
        title,
        body,
      })),
    });
  }
}

export async function createApprovalWorkflow(tenant: TenantContext, input: CreateApprovalWorkflowInput) {
  assertPermission(tenant, PERMISSIONS.approvalsManage);
  const name = normalizeText(input.name, "Workflow name", 120);
  const subjectType = normalizeText(input.subjectType, "Subject type", 80).toUpperCase();
  const steps = normalizeSteps(input.steps);

  return prisma.$transaction(async (tx) => {
    await assertStepTargetsBelongToTenant(tx, tenant.organizationId, steps);
    // A subject type has one active workflow template. Existing requests retain
    // their original workflow and continue through its configured steps.
    await tx.approvalWorkflow.updateMany({
      where: { organizationId: tenant.organizationId, subjectType, isActive: true },
      data: { isActive: false },
    });
    const workflow = await tx.approvalWorkflow.create({
      data: {
        organizationId: tenant.organizationId,
        name,
        subjectType,
        steps: { create: steps },
      },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "approvals.workflow.created",
        entityType: "ApprovalWorkflow",
        entityId: workflow.id,
        metadata: { name, subjectType, stepCount: steps.length },
      },
    });
    return workflow;
  });
}

export async function listApprovalWorkflows(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.approvalsRead);
  return prisma.approvalWorkflow.findMany({
    where: { organizationId: tenant.organizationId },
    include: { steps: { orderBy: { stepOrder: "asc" } } },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
}

export async function submitApprovalRequest(
  tenant: TenantContext,
  input: { workflowId: string; subjectType: string; subjectId: string; title: string },
) {
  assertPermission(tenant, PERMISSIONS.approvalsSubmit);
  const subjectType = normalizeText(input.subjectType, "Subject type", 80).toUpperCase();
  const subjectId = normalizeText(input.subjectId, "Subject ID", 128);
  const title = normalizeText(input.title, "Request title", 180);

  return prisma.$transaction(async (tx) => {
    const workflow = await tx.approvalWorkflow.findFirst({
      where: { id: input.workflowId, organizationId: tenant.organizationId, subjectType, isActive: true },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });
    if (!workflow || workflow.steps.length === 0) throw new Error("An active matching approval workflow was not found.");
    const request = await tx.approvalRequest.create({
      data: {
        organizationId: tenant.organizationId,
        workflowId: workflow.id,
        requestedByUserId: tenant.userId,
        subjectType,
        subjectId,
        title,
        currentStepOrder: workflow.steps[0].stepOrder,
      },
      include: { workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } }, decisions: true },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "approvals.request.submitted",
        entityType: "ApprovalRequest",
        entityId: request.id,
        metadata: { subjectType, subjectId, workflowId: workflow.id },
      },
    });
    await notifyApprovalStepAssignees(
      tx,
      tenant.organizationId,
      workflow.steps[0],
      "Approval required",
      `Your review is required for: ${title}`,
    );
    return request;
  });
}

export type ApprovalDecisionInput = { decision: "APPROVE" | "REJECT"; comment?: string };

export async function decideApprovalRequest(
  tenant: TenantContext,
  requestId: string,
  input: ApprovalDecisionInput,
) {
  assertPermission(tenant, PERMISSIONS.approvalsDecide);
  if (input.decision !== "APPROVE" && input.decision !== "REJECT") throw new Error("Approval decision is invalid.");
  const comment = input.comment?.trim() || null;
  if (comment && comment.length > 2000) throw new Error("Approval comments must be at most 2,000 characters.");

  return prisma.$transaction(async (tx) => {
    const request = await tx.approvalRequest.findFirst({
      where: { id: requestId, organizationId: tenant.organizationId, status: "PENDING" },
      include: { workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } } },
    });
    if (!request) throw new Error("Pending approval request not found.");
    if (request.requestedByUserId === tenant.userId) throw new Error("You cannot approve your own request.");
    const step = request.workflow.steps.find((item) => item.stepOrder === request.currentStepOrder);
    if (!step) throw new Error("The current approval step is not configured.");

    const membership = await tx.membership.findFirst({
      where: { organizationId: tenant.organizationId, userId: tenant.userId, status: "ACTIVE" },
      include: { roles: { select: { roleId: true } } },
    });
    if (!membership) throw new Error("An active organization membership is required.");
    const isAssignedMember = step.approverMembershipId === membership.id;
    const hasAssignedRole = step.approverRoleId !== null && membership.roles.some((role) => role.roleId === step.approverRoleId);
    if (!isAssignedMember && !hasAssignedRole) throw new Error("You are not assigned to the current approval step.");

    const nextStep = request.workflow.steps.find((item) => item.stepOrder === request.currentStepOrder + 1);
    const nextStatus = input.decision === "REJECT" ? "REJECTED" : nextStep ? "PENDING" : "APPROVED";
    const changed = await tx.approvalRequest.updateMany({
      where: {
        id: request.id,
        organizationId: tenant.organizationId,
        status: "PENDING",
        currentStepOrder: request.currentStepOrder,
      },
      data: {
        status: nextStatus,
        ...(input.decision === "APPROVE" && nextStep ? { currentStepOrder: nextStep.stepOrder } : {}),
        ...(nextStatus !== "PENDING" ? { completedAt: new Date() } : {}),
      },
    });
    if (changed.count !== 1) throw new Error("This approval request was already updated. Refresh and try again.");

    await tx.approvalDecision.create({
      data: {
        organizationId: tenant.organizationId,
        requestId: request.id,
        stepOrder: request.currentStepOrder,
        actorUserId: tenant.userId,
        decision: input.decision,
        comment,
      },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: input.decision === "APPROVE" ? "approvals.request.step_approved" : "approvals.request.rejected",
        entityType: "ApprovalRequest",
        entityId: request.id,
        metadata: { stepOrder: request.currentStepOrder, status: nextStatus },
      },
    });
    if (request.subjectType === "PURCHASE_ORDER" && nextStatus !== "PENDING") {
      const purchaseOrderStatus = nextStatus === "APPROVED" ? "APPROVED" : "REJECTED";
      const orderChanged = await tx.purchaseOrder.updateMany({
        where: {
          id: request.subjectId,
          organizationId: tenant.organizationId,
          status: "PENDING_APPROVAL",
        },
        data: { status: purchaseOrderStatus },
      });
      if (orderChanged.count !== 1) {
        throw new Error("The purchase order linked to this approval is no longer awaiting approval.");
      }
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: purchaseOrderStatus === "APPROVED" ? "procurement.order.approved" : "procurement.order.rejected",
          entityType: "PurchaseOrder",
          entityId: request.subjectId,
          metadata: { approvalRequestId: request.id },
        },
      });
    }
    if (request.subjectType === "FISCAL_YEAR_REOPEN" && nextStatus !== "PENDING") {
      const fiscalYear = await tx.fiscalYear.findFirst({
        where: { organizationId: tenant.organizationId, status: "CLOSED", closingJournalEntryId: request.subjectId },
        select: { id: true },
      });
      if (!fiscalYear) throw new Error("The fiscal year linked to this reopening request is no longer closed.");
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: nextStatus === "APPROVED" ? "finance.fiscal_year.reopening_approved" : "finance.fiscal_year.reopening_rejected",
          entityType: "FiscalYear",
          entityId: fiscalYear.id,
          metadata: { approvalRequestId: request.id, closingJournalEntryId: request.subjectId, comment },
        },
      });
    }
    if (request.subjectType === "FISCAL_YEAR_CLOSE" && nextStatus === "REJECTED") {
      const fiscalYear = await tx.fiscalYear.findFirst({
        where: { id: request.subjectId, organizationId: tenant.organizationId, status: "CLOSING" },
        select: { id: true, name: true, closingJournalEntryId: true },
      });
      if (!fiscalYear || !fiscalYear.closingJournalEntryId) {
        throw new Error("The fiscal year linked to this approval is no longer awaiting closure.");
      }
      const draft = await tx.journalEntry.findFirst({
        where: { id: fiscalYear.closingJournalEntryId, organizationId: tenant.organizationId, status: "DRAFT", sourceType: "FISCAL_YEAR_CLOSE" },
        select: { id: true },
      });
      if (!draft) throw new Error("The fiscal-year closing draft is no longer available.");
      await tx.journalEntry.delete({ where: { organizationId_id: { organizationId: tenant.organizationId, id: draft.id } } });
      await tx.fiscalYear.update({
        where: { organizationId_id: { organizationId: tenant.organizationId, id: fiscalYear.id } },
        data: { status: "OPEN", closingJournalEntryId: null, closedAt: null, closedByUserId: null },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.fiscal_year.closing_rejected",
          entityType: "FiscalYear",
          entityId: fiscalYear.id,
          metadata: { approvalRequestId: request.id, deletedDraftJournalId: draft.id },
        },
      });
    }
    if (request.subjectType === "EXPENSE" && nextStatus !== "PENDING") {
      const expenseStatus = nextStatus === "APPROVED" ? "APPROVED" : "REJECTED";
      const expense = await tx.expense.findFirst({
        where: { id: request.subjectId, organizationId: tenant.organizationId, status: "PENDING_APPROVAL" },
      });
      if (!expense) throw new Error("The expense linked to this approval is no longer awaiting approval.");
      if (expenseStatus === "APPROVED") {
        // Approval recognizes the employee reimbursement liability; payment is a separate cash event.
        await postOperationalJournal(tx, tenant, {
          journalNumber: ("EX-" + expense.id).slice(0, 64),
          sourceType: "EXPENSE_APPROVAL",
          sourceId: expense.id,
          description: "Approved expense " + expense.expenseNumber + " — " + expense.description,
          postingDate: expense.expenseDate,
          currency: expense.currency,
          lines: [
            { accountCode: "6000", mappingKey: "OPERATING_EXPENSE", debit: expense.amount, description: expense.category + " expense" },
            { accountCode: "2400", credit: expense.amount, description: "Employee reimbursement payable" },
          ],
        });
      }
      const expenseChanged = await tx.expense.updateMany({
        where: { id: expense.id, organizationId: tenant.organizationId, status: "PENDING_APPROVAL" },
        data: { status: expenseStatus },
      });
      if (expenseChanged.count !== 1) throw new Error("The expense linked to this approval was changed concurrently.");
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: expenseStatus === "APPROVED" ? "finance.expense.approved" : "finance.expense.rejected",
          entityType: "Expense",
          entityId: request.subjectId,
          metadata: { approvalRequestId: request.id },
        },
      });
    }
    if (nextStatus === "PENDING" && nextStep) {
      await notifyApprovalStepAssignees(
        tx,
        tenant.organizationId,
        nextStep,
        "Approval required",
        `Your review is required for: ${request.title}`,
      );
    } else {
      await tx.notification.create({
        data: {
          organizationId: tenant.organizationId,
          recipientUserId: request.requestedByUserId,
          type: nextStatus === "APPROVED" ? "approvals.completed" : "approvals.rejected",
          title: nextStatus === "APPROVED" ? "Approval completed" : "Approval rejected",
          body: `${request.title} was ${nextStatus === "APPROVED" ? "approved" : "rejected"}.`,
        },
      });
    }
    return tx.approvalRequest.findFirstOrThrow({
      where: { id: request.id, organizationId: tenant.organizationId },
      include: { decisions: { orderBy: { createdAt: "asc" } } },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listMyPendingApprovals(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.approvalsDecide);
  const membership = await prisma.membership.findFirst({
    where: { organizationId: tenant.organizationId, userId: tenant.userId, status: "ACTIVE" },
    include: { roles: { select: { roleId: true } } },
  });
  if (!membership) return [];
  const roleIds = membership.roles.map((role) => role.roleId);
  const pending = await prisma.approvalRequest.findMany({
    where: {
      organizationId: tenant.organizationId,
      status: "PENDING",
      requestedByUserId: { not: tenant.userId },
    },
    include: {
      decisions: true,
      workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return pending.filter((request) => {
    const step = request.workflow.steps.find((item) => item.stepOrder === request.currentStepOrder);
    return Boolean(step && (
      step.approverMembershipId === membership.id ||
      (step.approverRoleId !== null && roleIds.includes(step.approverRoleId))
    ));
  });
}
