import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export async function requestFiscalYearReopening(
  tenant: TenantContext,
  input: { fiscalYearId: string; reason: string },
) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 2000) {
    throw new Error("A reopening reason must contain between 10 and 2,000 characters.");
  }

  return prisma.$transaction(async (tx) => {
    const fiscalYear = await tx.fiscalYear.findFirst({
      where: { id: input.fiscalYearId, organizationId: tenant.organizationId, status: "CLOSED" },
      select: { id: true, name: true, endDate: true, closingJournalEntryId: true },
    });
    if (!fiscalYear || !fiscalYear.closingJournalEntryId) {
      throw new Error("Only a closed fiscal year with a recorded closing journal can be reopened.");
    }
    const closingJournal = await tx.journalEntry.findFirst({
      where: {
        id: fiscalYear.closingJournalEntryId,
        organizationId: tenant.organizationId,
        status: "POSTED",
        sourceType: "FISCAL_YEAR_CLOSE",
      },
      select: { id: true },
    });
    if (!closingJournal) throw new Error("The posted fiscal-year closing journal could not be found.");
    const existingReversal = await tx.journalEntry.findFirst({
      where: { organizationId: tenant.organizationId, reversalOfId: closingJournal.id },
      select: { id: true },
    });
    if (existingReversal) throw new Error("The closing journal has already been reversed.");

    const workflow = await tx.approvalWorkflow.findFirst({
      where: { organizationId: tenant.organizationId, subjectType: "FISCAL_YEAR_REOPEN", isActive: true },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });
    if (!workflow || workflow.steps.length === 0) {
      throw new Error("Configure an active FISCAL_YEAR_REOPEN approval workflow before requesting reopening.");
    }
    const pending = await tx.approvalRequest.findFirst({
      where: { organizationId: tenant.organizationId, subjectType: "FISCAL_YEAR_REOPEN", subjectId: closingJournal.id, status: { in: ["PENDING", "APPROVED"] } },
      select: { id: true },
    });
    if (pending) throw new Error("A fiscal-year reopening request is already pending or approved.");

    const request = await tx.approvalRequest.create({
      data: {
        organizationId: tenant.organizationId,
        workflowId: workflow.id,
        requestedByUserId: tenant.userId,
        subjectType: "FISCAL_YEAR_REOPEN",
        subjectId: closingJournal.id,
        title: "Reopen fiscal year " + fiscalYear.name,
        currentStepOrder: workflow.steps[0].stepOrder,
      },
    });
    const step = workflow.steps[0];
    const memberships = await tx.membership.findMany({
      where: {
        organizationId: tenant.organizationId,
        status: "ACTIVE",
        ...(step.approverMembershipId ? { id: step.approverMembershipId } : { roles: { some: { roleId: step.approverRoleId! } } }),
      },
      select: { userId: true },
    });
    const recipients = [...new Set(memberships.map((membership) => membership.userId))];
    if (recipients.length) {
      await tx.notification.createMany({
        data: recipients.map((recipientUserId) => ({
          organizationId: tenant.organizationId,
          recipientUserId,
          type: "approvals.action_required",
          title: "Fiscal-year reopening approval required",
          body: "Review the request to reopen " + fiscalYear.name + ". Reason: " + reason,
        })),
      });
    }
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "finance.fiscal_year.reopening_requested",
        entityType: "FiscalYear",
        entityId: fiscalYear.id,
        metadata: { approvalRequestId: request.id, closingJournalEntryId: closingJournal.id, reason },
      },
    });
    return request;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
