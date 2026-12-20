import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createAccountingPeriod, closeAccountingPeriod, reopenAccountingPeriod, generateFiscalYearPeriods, getAccountingPeriodCloseReadiness, getFiscalYearCloseReadiness, getFiscalYearClosingPreview, listFiscalYears } from "./accounting-periods";
import { createJournalEntry, createLedgerAccount, postJournalEntry, reverseJournalEntry, setLedgerAccountMapping } from "./general-ledger";
import { requestFiscalYearReopening } from "./fiscal-year-reopening";
import { createFiscalYearClosingDraft } from "./fiscal-year-closing";
import { decideApprovalRequest } from "@/modules/approvals/approval-service";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("accounting period controls", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("prevents overlapping periods and journal posting into closed periods, with audited reopening", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "period-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Period tenant", slug: "period-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "period-test", permissions: new Set([PERMISSIONS.ledgerRead, PERMISSIONS.ledgerManage]) };
    const period = await createAccountingPeriod(tenant, { name: "January 2026", startDate: "2026-01-01", endDate: "2026-01-31" });
    await expect(createAccountingPeriod(tenant, { name: "Overlapping", startDate: "2026-01-15", endDate: "2026-02-15" })).rejects.toThrow("overlap");
    const cash = await createLedgerAccount(tenant, { code: "1000", name: "Cash", type: "ASSET" });
    const capital = await createLedgerAccount(tenant, { code: "3000", name: "Capital", type: "EQUITY" });
    const draft = await createJournalEntry(tenant, { journalNumber: "PERIOD-001", postingDate: "2026-01-15", description: "Opening capital", lines: [{ accountId: cash.id, debit: "100" }, { accountId: capital.id, credit: "100" }] });
    await expect(closeAccountingPeriod(tenant, period.id)).rejects.toThrow("draft journals");
    const blockedReadiness = await getAccountingPeriodCloseReadiness(tenant, period.id);
    expect(blockedReadiness.ready).toBe(false);
    expect(blockedReadiness.checks.find((check) => check.key === "draft_journals")?.count).toBe(1);
    await postJournalEntry(tenant, draft.id);
    await closeAccountingPeriod(tenant, period.id);
    const blocked = await createJournalEntry(tenant, { journalNumber: "PERIOD-002", postingDate: "2026-01-20", description: "Late journal", lines: [{ accountId: cash.id, debit: "10" }, { accountId: capital.id, credit: "10" }] });
    await expect(postJournalEntry(tenant, blocked.id)).rejects.toThrow("closed accounting period");
    await reopenAccountingPeriod(tenant, period.id);
    await expect(postJournalEntry(tenant, blocked.id)).resolves.toMatchObject({ status: "POSTED" });
    const generated = await generateFiscalYearPeriods(tenant, { fiscalYearName: "FY 2026/27", startDate: "2026-04-01" });
    expect(generated.count).toBe(12);
    expect(generated.fiscalYear.name).toBe("FY 2026/27");
    expect(generated.fiscalYear.startDate.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(await prisma.accountingPeriod.count({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id } })).toBe(12);
    expect(await prisma.fiscalYear.count({ where: { organizationId: organization.id } })).toBe(1);
    const fiscalYearRegister = await listFiscalYears(tenant);
    expect(fiscalYearRegister).toHaveLength(1);
    expect(fiscalYearRegister[0]._count.periods).toBe(12);
    const fiscalYearReadiness = await getFiscalYearCloseReadiness(tenant, generated.fiscalYear.id);
    expect(fiscalYearReadiness.ready).toBe(false);
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_configured")?.passed).toBe(true);
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_contiguous")?.passed).toBe(true);
    const firstFiscalPeriod = await prisma.accountingPeriod.findFirstOrThrow({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id, startDate: generated.periods[0].startDate } });
    await prisma.accountingPeriod.update({ where: { organizationId_id: { organizationId: organization.id, id: firstFiscalPeriod.id } }, data: { endDate: new Date("2026-04-29T23:59:59.999Z") } });
    const incompleteCoverage = await getFiscalYearCloseReadiness(tenant, generated.fiscalYear.id);
    expect(incompleteCoverage.checks.find((check) => check.key === "periods_contiguous")?.passed).toBe(false);
    await prisma.accountingPeriod.update({ where: { organizationId_id: { organizationId: organization.id, id: firstFiscalPeriod.id } }, data: { endDate: new Date("2026-04-30T23:59:59.999Z") } });
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_closed")?.count).toBe(12);
    expect(generated.periods[0].startDate.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(generated.periods[11].endDate.toISOString().slice(0, 10)).toBe("2027-03-31");
    const revenue = await createLedgerAccount(tenant, { code: "4100", name: "Consulting revenue", type: "REVENUE" });
    const expense = await createLedgerAccount(tenant, { code: "6100", name: "Rent expense", type: "EXPENSE" });
    const retainedEarnings = await createLedgerAccount(tenant, { code: "3110", name: "Retained earnings control", type: "EQUITY" });
    await setLedgerAccountMapping(tenant, "RETAINED_EARNINGS", retainedEarnings.id);
    const revenueJournal = await createJournalEntry(tenant, { journalNumber: "FY-REV-001", postingDate: "2026-04-10", description: "Fiscal year revenue", lines: [{ accountId: cash.id, debit: "500" }, { accountId: revenue.id, credit: "500" }] });
    await postJournalEntry(tenant, revenueJournal.id);
    const expenseJournal = await createJournalEntry(tenant, { journalNumber: "FY-EXP-001", postingDate: "2026-04-15", description: "Fiscal year expense", lines: [{ accountId: expense.id, debit: "200" }, { accountId: cash.id, credit: "200" }] });
    await postJournalEntry(tenant, expenseJournal.id);
    const closingPreview = await getFiscalYearClosingPreview(tenant, { fiscalYearId: generated.fiscalYear.id });
    expect(closingPreview.retainedEarningsMappingConfigured).toBe(true);
    expect(closingPreview.revenueAndExpenseNet.toString()).toBe("300");
    expect(closingPreview.balanced).toBe(true);
    expect(closingPreview.proposedLines).toHaveLength(3);
    expect(closingPreview.canCreateClosingDraft).toBe(false);
    await expect(generateFiscalYearPeriods(tenant, { fiscalYearName: "Duplicate FY", startDate: "2026-04-01" })).rejects.toThrow("conflicts");
    await expect(generateFiscalYearPeriods(tenant, { fiscalYearName: "FY 2026/27", startDate: "2027-04-01" })).rejects.toThrow("conflicts");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.accounting_period.closed", entityId: period.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.accounting_period.reopened", entityId: period.id } })).toBe(1);
  });
  it("routes a fiscal-year closing draft through approval and closes atomically on posting", async () => {
    const suffix = randomUUID();
    const requester = await prisma.user.create({ data: { email: "fy-requester-" + suffix + "@example.invalid" } });
    const approver = await prisma.user.create({ data: { email: "fy-approver-" + suffix + "@example.invalid" } });
    userIds.push(requester.id, approver.id);
    const organization = await prisma.organization.create({ data: { name: "Fiscal close tenant", slug: "fy-close-" + suffix } });
    organizationIds.push(organization.id);
    const requesterMembership = await prisma.membership.create({ data: { organizationId: organization.id, userId: requester.id, status: "ACTIVE" } });
    const approverMembership = await prisma.membership.create({ data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE" } });
    const requesterTenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: requester.id, membershipId: requesterMembership.id, permissions: new Set([PERMISSIONS.ledgerRead, PERMISSIONS.ledgerManage]) };
    const approverTenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: approver.id, membershipId: approverMembership.id, permissions: new Set([PERMISSIONS.approvalsDecide]) };

    const generated = await generateFiscalYearPeriods(requesterTenant, { fiscalYearName: "FY Close Test", startDate: "2026-04-01" });
    const cash = await createLedgerAccount(requesterTenant, { code: "1000", name: "Cash", type: "ASSET" });
    const revenue = await createLedgerAccount(requesterTenant, { code: "4100", name: "Revenue", type: "REVENUE" });
    const expense = await createLedgerAccount(requesterTenant, { code: "6100", name: "Expense", type: "EXPENSE" });
    const retained = await createLedgerAccount(requesterTenant, { code: "3100", name: "Retained earnings", type: "EQUITY" });
    await setLedgerAccountMapping(requesterTenant, "RETAINED_EARNINGS", retained.id);
    const income = await createJournalEntry(requesterTenant, { journalNumber: "FY-CLOSE-REV", postingDate: "2026-04-10", description: "Revenue", lines: [{ accountId: cash.id, debit: "800" }, { accountId: revenue.id, credit: "800" }] });
    await postJournalEntry(requesterTenant, income.id);
    const cost = await createJournalEntry(requesterTenant, { journalNumber: "FY-CLOSE-EXP", postingDate: "2026-04-12", description: "Expense", lines: [{ accountId: expense.id, debit: "300" }, { accountId: cash.id, credit: "300" }] });
    await postJournalEntry(requesterTenant, cost.id);

    for (const period of generated.periods) {
      const persisted = await prisma.accountingPeriod.findFirstOrThrow({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id, startDate: period.startDate } });
      await closeAccountingPeriod(requesterTenant, persisted.id);
    }
    const workflow = await prisma.approvalWorkflow.create({
      data: {
        organizationId: organization.id,
        name: "Fiscal year close approval",
        subjectType: "FISCAL_YEAR_CLOSE",
        steps: { create: [{ stepOrder: 1, name: "Finance approver", approverMembershipId: approverMembership.id }] },
      },
    });
    const draft = await createFiscalYearClosingDraft(requesterTenant, { fiscalYearId: generated.fiscalYear.id, journalNumber: "FY-CLOSE-JE-001" });
    expect(draft.status).toBe("DRAFT");
    expect(await prisma.fiscalYear.findFirstOrThrow({ where: { id: generated.fiscalYear.id } })).toMatchObject({ status: "CLOSING", closingJournalEntryId: draft.id });
    const firstRequest = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectType: "FISCAL_YEAR_CLOSE", subjectId: generated.fiscalYear.id, workflowId: workflow.id } });
    await expect(postJournalEntry(requesterTenant, draft.id)).rejects.toThrow("final workflow approval");
    await decideApprovalRequest(approverTenant, firstRequest.id, { decision: "REJECT", comment: "Please correct and resubmit." });
    expect(await prisma.fiscalYear.findFirstOrThrow({ where: { id: generated.fiscalYear.id } })).toMatchObject({ status: "OPEN", closingJournalEntryId: null });
    expect(await prisma.journalEntry.findFirst({ where: { id: draft.id, organizationId: organization.id } })).toBeNull();
    const resubmittedDraft = await createFiscalYearClosingDraft(requesterTenant, { fiscalYearId: generated.fiscalYear.id, journalNumber: "FY-CLOSE-JE-002" });
    const request = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectType: "FISCAL_YEAR_CLOSE", subjectId: generated.fiscalYear.id, workflowId: workflow.id, status: "PENDING" } });
    await expect(postJournalEntry(requesterTenant, resubmittedDraft.id)).rejects.toThrow("final workflow approval");
    await decideApprovalRequest(approverTenant, request.id, { decision: "APPROVE", comment: "Reviewed and approved." });
    const posted = await postJournalEntry(requesterTenant, resubmittedDraft.id);
    expect(posted.status).toBe("POSTED");
    expect(await prisma.fiscalYear.findFirstOrThrow({ where: { id: generated.fiscalYear.id } })).toMatchObject({ status: "CLOSED", closingJournalEntryId: resubmittedDraft.id });
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.fiscal_year.closed", entityId: generated.fiscalYear.id } })).toBe(1);
    const closedMonth = await prisma.accountingPeriod.findFirstOrThrow({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id } });
    await expect(reopenAccountingPeriod(requesterTenant, closedMonth.id)).rejects.toThrow("fiscal year is closing or closed");
    const reopenWorkflow = await prisma.approvalWorkflow.create({
      data: {
        organizationId: organization.id,
        name: "Fiscal year reopen approval",
        subjectType: "FISCAL_YEAR_REOPEN",
        steps: { create: [{ stepOrder: 1, name: "Finance controller", approverMembershipId: approverMembership.id }] },
      },
    });
    const reopenRequest = await requestFiscalYearReopening(requesterTenant, { fiscalYearId: generated.fiscalYear.id, reason: "Correct a material year-end adjustment discovered after close." });
    expect(reopenRequest.subjectId).toBe(resubmittedDraft.id);
    await expect(reverseJournalEntry(requesterTenant, resubmittedDraft.id, "FY-REOPEN-REV-001", new Date("2027-03-31T23:59:59.999Z"))).rejects.toThrow("approved fiscal-year reopening request");
    await decideApprovalRequest(approverTenant, reopenRequest.id, { decision: "APPROVE", comment: "Reopening is justified." });
    await expect(requestFiscalYearReopening(requesterTenant, { fiscalYearId: generated.fiscalYear.id, reason: "Do not create a duplicate approved reopening request." })).rejects.toThrow("already pending or approved");
    const reversal = await reverseJournalEntry(requesterTenant, resubmittedDraft.id, "FY-REOPEN-REV-001", new Date("2027-03-31T23:59:59.999Z"));
    expect(reversal.reversalOfId).toBe(resubmittedDraft.id);
    expect(await prisma.fiscalYear.findFirstOrThrow({ where: { id: generated.fiscalYear.id } })).toMatchObject({ status: "OPEN", closingJournalEntryId: null });
    expect(await prisma.accountingPeriod.count({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id, status: "OPEN" } })).toBe(12);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.fiscal_year.reopened", entityId: generated.fiscalYear.id } })).toBe(1);
    for (const period of generated.periods) {
      const persisted = await prisma.accountingPeriod.findFirstOrThrow({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id, startDate: period.startDate } });
      await closeAccountingPeriod(requesterTenant, persisted.id);
    }
    const secondClosingDraft = await createFiscalYearClosingDraft(requesterTenant, { fiscalYearId: generated.fiscalYear.id, journalNumber: "FY-CLOSE-JE-003" });
    expect(secondClosingDraft.status).toBe("DRAFT");
    expect(secondClosingDraft.id).not.toBe(resubmittedDraft.id);
    expect(await prisma.approvalRequest.count({ where: { organizationId: organization.id, workflowId: workflow.id, subjectType: "FISCAL_YEAR_CLOSE", subjectId: generated.fiscalYear.id } })).toBe(3);
  });

});
