import "server-only";

import { randomUUID } from "node:crypto";

import { FiscalYearStatus, JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { getFiscalYearClosingPreview } from "./accounting-periods";

export async function createFiscalYearClosingDraft(
  tenant: TenantContext,
  input: { fiscalYearId: string; journalNumber: string },
) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const journalNumber = input.journalNumber.trim().toUpperCase();
  if (!journalNumber || journalNumber.length > 64) throw new Error("Closing journal number must contain between 1 and 64 characters.");

  const preview = await getFiscalYearClosingPreview(tenant, { fiscalYearId: input.fiscalYearId });
  if (!preview.canCreateClosingDraft) throw new Error("Fiscal year is not ready for a closing draft. Resolve all readiness checks and retained-earnings mapping first.");
  if (preview.proposedLines.length < 2 || !preview.balanced) throw new Error("The proposed closing journal is not a valid balanced journal.");

  try {
    return await prisma.$transaction(async (tx) => {
      const fiscalYear = await tx.fiscalYear.findFirst({
        where: { id: input.fiscalYearId, organizationId: tenant.organizationId },
      });
      if (!fiscalYear) throw new Error("Fiscal year not found.");
      if (fiscalYear.status !== FiscalYearStatus.OPEN) throw new Error("Fiscal year is already closing or closed.");

      const [openPeriods, drafts, openReconciliations, unmatchedTransactions] = await Promise.all([
        tx.accountingPeriod.count({ where: { organizationId: tenant.organizationId, fiscalYearId: fiscalYear.id, status: "OPEN" } }),
        tx.journalEntry.count({ where: { organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT, postingDate: { gte: fiscalYear.startDate, lte: fiscalYear.endDate } } }),
        tx.bankReconciliation.count({ where: { organizationId: tenant.organizationId, status: "OPEN", periodStart: { lte: fiscalYear.endDate }, periodEnd: { gte: fiscalYear.startDate } } }),
        tx.bankTransaction.count({ where: { organizationId: tenant.organizationId, status: "UNMATCHED", transactionDate: { gte: fiscalYear.startDate, lte: fiscalYear.endDate } } }),
      ]);
      if (openPeriods || drafts || openReconciliations || unmatchedTransactions) {
        throw new Error("Fiscal year close readiness changed. Refresh the preview and resolve all outstanding items.");
      }

      const workflow = await tx.approvalWorkflow.findFirst({
        where: { organizationId: tenant.organizationId, subjectType: "FISCAL_YEAR_CLOSE", isActive: true },
        include: { steps: { orderBy: { stepOrder: "asc" } } },
      });
      if (!workflow || workflow.steps.length === 0) {
        throw new Error("Configure an active FISCAL_YEAR_CLOSE approval workflow before creating a closing draft.");
      }

      const journal = await tx.journalEntry.create({
        data: {
          organizationId: tenant.organizationId,
          journalNumber,
          sourceType: "FISCAL_YEAR_CLOSE",
          sourceId: fiscalYear.id + ":" + randomUUID(),
          description: "Fiscal year closing entries — " + fiscalYear.name,
          postingDate: fiscalYear.endDate,
          currency: preview.currency,
          createdByUserId: tenant.userId,
          lines: {
            create: preview.proposedLines.map((line, index) => ({
              accountId: line.accountId,
              lineNumber: index + 1,
              debit: line.debit,
              credit: line.credit,
              description: "Fiscal year closing — " + line.code + " " + line.name,
            })),
          },
        },
        include: { lines: { orderBy: { lineNumber: "asc" } } },
      });
      const changed = await tx.fiscalYear.updateMany({
        where: { id: fiscalYear.id, organizationId: tenant.organizationId, status: FiscalYearStatus.OPEN },
        data: { status: FiscalYearStatus.CLOSING, closingJournalEntryId: journal.id },
      });
      if (changed.count !== 1) throw new Error("Fiscal year state changed during draft creation. Refresh and retry.");
      const approvalRequest = await tx.approvalRequest.create({
        data: {
          organizationId: tenant.organizationId,
          workflowId: workflow.id,
          requestedByUserId: tenant.userId,
          subjectType: "FISCAL_YEAR_CLOSE",
          subjectId: fiscalYear.id,
          title: "Close fiscal year " + fiscalYear.name,
          currentStepOrder: workflow.steps[0].stepOrder,
        },
      });
      const firstStep = workflow.steps[0];
      const assignedMemberships = await tx.membership.findMany({
        where: {
          organizationId: tenant.organizationId,
          status: "ACTIVE",
          ...(firstStep.approverMembershipId
            ? { id: firstStep.approverMembershipId }
            : { roles: { some: { roleId: firstStep.approverRoleId! } } }),
      },
        select: { userId: true },
      });
      const recipients = [...new Set(assignedMemberships.map((membership) => membership.userId))];
      if (recipients.length) {
        await tx.notification.createMany({
          data: recipients.map((recipientUserId) => ({
            organizationId: tenant.organizationId,
            recipientUserId,
            type: "approvals.action_required",
            title: "Fiscal-year close approval required",
            body: "Your review is required for the closing draft for " + fiscalYear.name + ".",
          })),
        });
      }
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.fiscal_year.closing_draft_created",
          entityType: "FiscalYear",
          entityId: fiscalYear.id,
          metadata: { journalEntryId: journal.id, approvalRequestId: approvalRequest.id, journalNumber, currency: preview.currency, lineCount: journal.lines.length },
        },
      });
      return journal;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      throw new Error("Fiscal year closing draft conflicts with another request. Refresh and retry.");
    }
    throw error;
  }
}
