import { AccountType, AccountingPeriodStatus, JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

function dateOnly(value: string, label: string, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(label + " must be a valid YYYY-MM-DD date.");
  const date = new Date(value + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(label + " is not a real calendar date.");
  return date;
}

export async function listAccountingPeriods(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.accountingPeriod.findMany({ where: { organizationId: tenant.organizationId }, orderBy: [{ startDate: "desc" }] });
}

export async function listFiscalYears(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.fiscalYear.findMany({
    where: { organizationId: tenant.organizationId },
    include: { _count: { select: { periods: true } } },
    orderBy: [{ startDate: "desc" }],
  });
}

export async function createAccountingPeriod(tenant: TenantContext, input: { name: string; startDate: string; endDate: string }) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new Error("Period name must be between 2 and 80 characters.");
  const startDate = dateOnly(input.startDate, "Start date");
  const endDate = dateOnly(input.endDate, "End date", true);
  if (startDate > endDate) throw new Error("Accounting period start must be on or before its end.");
  try {
    return await prisma.$transaction(async (tx) => {
      const overlap = await tx.accountingPeriod.findFirst({ where: { organizationId: tenant.organizationId, startDate: { lte: endDate }, endDate: { gte: startDate } }, select: { id: true } });
      if (overlap) throw new Error("Accounting periods cannot overlap.");
      const period = await tx.accountingPeriod.create({ data: { organizationId: tenant.organizationId, name, startDate, endDate } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.created", entityType: "AccountingPeriod", entityId: period.id, metadata: { name, startDate: startDate.toISOString(), endDate: endDate.toISOString() } } });
      return period;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) throw new Error("The period overlaps or conflicts with another period. Refresh and retry.");
    throw error;
  }
}

export async function closeAccountingPeriod(tenant: TenantContext, periodId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, organizationId: tenant.organizationId } });
    if (!period) throw new Error("Accounting period not found.");
    if (period.status === AccountingPeriodStatus.CLOSED) throw new Error("Accounting period is already closed.");
    const drafts = await tx.journalEntry.count({ where: { organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT, postingDate: { gte: period.startDate, lte: period.endDate } } });
    if (drafts) throw new Error("Resolve all draft journals in this period before closing it.");
    const [openReconciliations, unmatchedBankTransactions] = await Promise.all([
      tx.bankReconciliation.count({ where: { organizationId: tenant.organizationId, status: "OPEN", periodStart: { lte: period.endDate }, periodEnd: { gte: period.startDate } } }),
      tx.bankTransaction.count({ where: { organizationId: tenant.organizationId, status: "UNMATCHED", transactionDate: { gte: period.startDate, lte: period.endDate } } }),
    ]);
    if (openReconciliations) throw new Error("Complete all overlapping bank reconciliations before closing this period.");
    if (unmatchedBankTransactions) throw new Error("Match or resolve all bank statement transactions before closing this period.");
    const result = await tx.accountingPeriod.updateMany({ where: { id: period.id, organizationId: tenant.organizationId, status: AccountingPeriodStatus.OPEN }, data: { status: AccountingPeriodStatus.CLOSED, closedAt: new Date(), closedByUserId: tenant.userId } });
    if (result.count !== 1) throw new Error("Accounting period changed during closing. Refresh and retry.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.closed", entityType: "AccountingPeriod", entityId: period.id, metadata: { name: period.name } } });
    return tx.accountingPeriod.findFirstOrThrow({ where: { id: period.id, organizationId: tenant.organizationId } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reopenAccountingPeriod(tenant: TenantContext, periodId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, organizationId: tenant.organizationId } });
    if (!period) throw new Error("Accounting period not found.");
    if (period.status !== AccountingPeriodStatus.CLOSED) throw new Error("Only a closed accounting period can be reopened.");
    if (period.fiscalYearId) {
      const fiscalYear = await tx.fiscalYear.findFirst({
        where: { id: period.fiscalYearId, organizationId: tenant.organizationId },
        select: { status: true },
      });
      if (fiscalYear && fiscalYear.status !== "OPEN") {
        throw new Error("A monthly period cannot be reopened while its fiscal year is closing or closed.");
      }
    }
    const result = await tx.accountingPeriod.updateMany({ where: { id: period.id, organizationId: tenant.organizationId, status: AccountingPeriodStatus.CLOSED }, data: { status: AccountingPeriodStatus.OPEN, closedAt: null, closedByUserId: null } });
    if (result.count !== 1) throw new Error("Accounting period changed during reopening. Refresh and retry.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.reopened", entityType: "AccountingPeriod", entityId: period.id, metadata: { name: period.name } } });
    return tx.accountingPeriod.findFirstOrThrow({ where: { id: period.id, organizationId: tenant.organizationId } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Legacy organizations without configured periods remain operable during rollout. Once configured, every posting date must belong to an open period. */
export async function assertPostingDateInOpenPeriod(tx: Prisma.TransactionClient, organizationId: string, postingDate: Date) {
  const configured = await tx.accountingPeriod.count({ where: { organizationId } });
  if (!configured) return;
  const period = await tx.accountingPeriod.findFirst({ where: { organizationId, startDate: { lte: postingDate }, endDate: { gte: postingDate } }, select: { status: true } });
  if (!period) throw new Error("Posting date is outside every configured accounting period.");
  if (period.status !== AccountingPeriodStatus.OPEN) throw new Error("Posting date belongs to a closed accounting period.");
}

/**
 * Creates a contiguous 12-period fiscal year beginning on the first day of a
 * month. All periods are created atomically; no partial fiscal year is left
 * behind if any date range conflicts with an existing period.
 */
export async function generateFiscalYearPeriods(
  tenant: TenantContext,
  input: { fiscalYearName: string; startDate: string },
) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const fiscalYearName = input.fiscalYearName.trim();
  if (fiscalYearName.length < 2 || fiscalYearName.length > 60) {
    throw new Error("Fiscal year name must be between 2 and 60 characters.");
  }
  const startDate = dateOnly(input.startDate, "Fiscal year start");
  if (startDate.getUTCDate() !== 1) {
    throw new Error("A fiscal year must start on the first day of a month.");
  }

  const periods = Array.from({ length: 12 }, (_, index) => {
    const start = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + index, 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0, 23, 59, 59, 999));
    const monthName = start.toLocaleString("en", { month: "short", timeZone: "UTC" });
    return {
      name: `${fiscalYearName} · ${monthName} ${start.getUTCFullYear()}`,
      startDate: start,
      endDate: end,
    };
  });

  try {
    return await prisma.$transaction(async (tx) => {
    const fiscalYearOverlap = await tx.fiscalYear.findFirst({
      where: {
        organizationId: tenant.organizationId,
        startDate: { lte: periods[11].endDate },
        endDate: { gte: periods[0].startDate },
      },
      select: { id: true },
    });
    if (fiscalYearOverlap) throw new Error("Fiscal year generation conflicts with an existing fiscal year.");

    for (const period of periods) {
      const overlap = await tx.accountingPeriod.findFirst({
        where: {
          organizationId: tenant.organizationId,
          startDate: { lte: period.endDate },
          endDate: { gte: period.startDate },
        },
        select: { id: true },
      });
      if (overlap) throw new Error("Fiscal year generation conflicts with an existing accounting period.");
    }

    const fiscalYear = await tx.fiscalYear.create({
      data: {
        organizationId: tenant.organizationId,
        name: fiscalYearName,
        startDate: periods[0].startDate,
        endDate: periods[11].endDate,
      },
    });
    const created = await tx.accountingPeriod.createMany({
      data: periods.map((period) => ({
        ...period,
        organizationId: tenant.organizationId,
        fiscalYearId: fiscalYear.id,
      })),
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "finance.fiscal_year.created",
        entityType: "FiscalYear",
        entityId: fiscalYear.id,
        metadata: {
          fiscalYearName,
          periodCount: created.count,
          startDate: periods[0].startDate.toISOString(),
          endDate: periods[11].endDate.toISOString(),
        },
      },
    });
    return { fiscalYear, count: created.count, periods };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      throw new Error("Fiscal year name or date range conflicts with an existing fiscal year. Refresh and retry.");
    }
    throw error;
  }
}


export type FiscalYearCloseCheck = {
  key: "periods_configured" | "periods_contiguous" | "periods_closed" | "draft_journals" | "open_reconciliations" | "unmatched_bank_transactions";
  label: string;
  count: number;
  passed: boolean;
};

/** Read-only fiscal-year close assessment; no closing journals or ledger mutations are performed. */
export async function getFiscalYearCloseReadiness(tenant: TenantContext, fiscalYearId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  const fiscalYear = await prisma.fiscalYear.findFirst({
    where: { id: fiscalYearId, organizationId: tenant.organizationId },
    include: { periods: { select: { id: true, status: true, startDate: true, endDate: true }, orderBy: { startDate: "asc" } } },
  });
  if (!fiscalYear) throw new Error("Fiscal year not found.");

  const [draftJournals, openReconciliations, unmatchedBankTransactions] = await Promise.all([
    prisma.journalEntry.count({
      where: { organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT, postingDate: { gte: fiscalYear.startDate, lte: fiscalYear.endDate } },
    }),
    prisma.bankReconciliation.count({
      where: { organizationId: tenant.organizationId, status: "OPEN", periodStart: { lte: fiscalYear.endDate }, periodEnd: { gte: fiscalYear.startDate } },
    }),
    prisma.bankTransaction.count({
      where: { organizationId: tenant.organizationId, status: "UNMATCHED", transactionDate: { gte: fiscalYear.startDate, lte: fiscalYear.endDate } },
    }),
  ]);
  const configuredPeriods = fiscalYear.periods.length;
  const openPeriods = fiscalYear.periods.filter((period) => period.status === AccountingPeriodStatus.OPEN).length;
  const periodsContiguous = configuredPeriods === 12 && fiscalYear.periods.every((period, index) => {
    const expectedStart = new Date(Date.UTC(fiscalYear.startDate.getUTCFullYear(), fiscalYear.startDate.getUTCMonth() + index, 1));
    const expectedEnd = new Date(Date.UTC(expectedStart.getUTCFullYear(), expectedStart.getUTCMonth() + 1, 0, 23, 59, 59, 999));
    return period.startDate.getTime() === expectedStart.getTime() && period.endDate.getTime() === expectedEnd.getTime();
  }) && fiscalYear.endDate.getTime() === fiscalYear.periods[11]?.endDate.getTime();
  const checks: FiscalYearCloseCheck[] = [
    { key: "periods_configured", label: "Monthly periods configured (12 expected)", count: configuredPeriods, passed: configuredPeriods === 12 },
    { key: "periods_contiguous", label: "Periods cover the fiscal year as twelve exact consecutive months", count: periodsContiguous ? 12 : 0, passed: periodsContiguous },
    { key: "periods_closed", label: "Open monthly periods remaining", count: openPeriods, passed: openPeriods === 0 },
    { key: "draft_journals", label: "Draft journal entries", count: draftJournals, passed: draftJournals === 0 },
    { key: "open_reconciliations", label: "Open bank reconciliations overlapping this fiscal year", count: openReconciliations, passed: openReconciliations === 0 },
    { key: "unmatched_bank_transactions", label: "Unmatched bank statement transactions", count: unmatchedBankTransactions, passed: unmatchedBankTransactions === 0 },
  ];
  return { fiscalYearId: fiscalYear.id, fiscalYearName: fiscalYear.name, status: fiscalYear.status, checks, ready: fiscalYear.status === "OPEN" && checks.every((check) => check.passed) };
}


export async function getFiscalYearClosingPreview(tenant: TenantContext, input: { fiscalYearId: string; currency?: string }) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  const [organization, fiscalYear] = await Promise.all([
    prisma.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
    prisma.fiscalYear.findFirst({ where: { id: input.fiscalYearId, organizationId: tenant.organizationId } }),
  ]);
  const currency = (input.currency ?? organization?.currency ?? "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Closing preview currency must be a three-letter ISO currency code.");
  if (!fiscalYear) throw new Error("Fiscal year not found.");
  const [mapping, lines, readiness] = await Promise.all([
    prisma.ledgerAccountMapping.findFirst({
      where: { organizationId: tenant.organizationId, key: "RETAINED_EARNINGS", account: { isActive: true, type: AccountType.EQUITY } },
      include: { account: { select: { id: true, code: true, name: true, type: true } } },
    }),
    prisma.journalEntryLine.findMany({
      where: {
        organizationId: tenant.organizationId,
        journalEntry: {
          organizationId: tenant.organizationId,
          status: JournalEntryStatus.POSTED,
          currency,
          postingDate: { gte: fiscalYear.startDate, lte: fiscalYear.endDate },
        },
      },
      include: { account: { select: { id: true, code: true, name: true, type: true } } },
    }),
    getFiscalYearCloseReadiness(tenant, input.fiscalYearId),
  ]);
  const totals = new Map<string, { account: { id: string; code: string; name: string; type: AccountType }; debit: Prisma.Decimal; credit: Prisma.Decimal }>();
  for (const line of lines) {
    if (line.account.type !== AccountType.REVENUE && line.account.type !== AccountType.EXPENSE) continue;
    const current = totals.get(line.accountId) ?? {
      account: line.account,
      debit: new Prisma.Decimal(0),
      credit: new Prisma.Decimal(0),
    };
    current.debit = current.debit.plus(line.debit);
    current.credit = current.credit.plus(line.credit);
    totals.set(line.accountId, current);
  }
  const proposedLines: Array<{ accountId: string; code: string; name: string; debit: Prisma.Decimal; credit: Prisma.Decimal }> = [];
  let totalDebits = new Prisma.Decimal(0);
  let totalCredits = new Prisma.Decimal(0);
  for (const item of totals.values()) {
    const net = item.account.type === AccountType.REVENUE
      ? item.credit.minus(item.debit)
      : item.debit.minus(item.credit);
    if (net.isZero()) continue;
    const debit = item.account.type === AccountType.REVENUE
      ? (net.gt(0) ? net : new Prisma.Decimal(0))
      : (net.lt(0) ? net.abs() : new Prisma.Decimal(0));
    const credit = item.account.type === AccountType.REVENUE
      ? (net.lt(0) ? net.abs() : new Prisma.Decimal(0))
      : (net.gt(0) ? net : new Prisma.Decimal(0));
    proposedLines.push({ accountId: item.account.id, code: item.account.code, name: item.account.name, debit, credit });
    totalDebits = totalDebits.plus(debit);
    totalCredits = totalCredits.plus(credit);
  }
  const netProfit = totalDebits.minus(totalCredits);
  if (mapping && !netProfit.isZero()) {
    const debit = netProfit.lt(0) ? netProfit.abs() : new Prisma.Decimal(0);
    const credit = netProfit.gt(0) ? netProfit : new Prisma.Decimal(0);
    proposedLines.push({ accountId: mapping.account.id, code: mapping.account.code, name: mapping.account.name, debit, credit });
    totalDebits = totalDebits.plus(debit);
    totalCredits = totalCredits.plus(credit);
  }
  const balanced = totalDebits.equals(totalCredits);
  return {
    fiscalYearId: fiscalYear.id,
    fiscalYearName: fiscalYear.name,
    currency,
    retainedEarningsAccount: mapping?.account ?? null,
    retainedEarningsMappingConfigured: Boolean(mapping),
    revenueAndExpenseNet: netProfit,
    proposedLines,
    totalDebits,
    totalCredits,
    balanced,
    readiness,
    canCreateClosingDraft: fiscalYear.status === "OPEN" && readiness.ready && Boolean(mapping) && balanced && proposedLines.length >= 2 && totalDebits.gt(0),
  };
}

export type AccountingPeriodCloseCheck = {
  key: "draft_journals" | "open_reconciliations" | "unmatched_bank_transactions";
  label: string;
  count: number;
  passed: boolean;
};

/** Read-only close-readiness assessment. It never posts, reconciles, or mutates financial records. */
export async function getAccountingPeriodCloseReadiness(tenant: TenantContext, periodId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  const period = await prisma.accountingPeriod.findFirst({
    where: { id: periodId, organizationId: tenant.organizationId },
  });
  if (!period) throw new Error("Accounting period not found.");

  const [draftJournals, openReconciliations, unmatchedBankTransactions] = await Promise.all([
    prisma.journalEntry.count({
      where: { organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT, postingDate: { gte: period.startDate, lte: period.endDate } },
    }),
    prisma.bankReconciliation.count({
      where: { organizationId: tenant.organizationId, status: "OPEN", periodStart: { lte: period.endDate }, periodEnd: { gte: period.startDate } },
    }),
    prisma.bankTransaction.count({
      where: { organizationId: tenant.organizationId, status: "UNMATCHED", transactionDate: { gte: period.startDate, lte: period.endDate } },
    }),
  ]);

  const checks: AccountingPeriodCloseCheck[] = [
    { key: "draft_journals", label: "Draft journal entries", count: draftJournals, passed: draftJournals === 0 },
    { key: "open_reconciliations", label: "Open bank reconciliations overlapping this period", count: openReconciliations, passed: openReconciliations === 0 },
    { key: "unmatched_bank_transactions", label: "Unmatched bank statement transactions", count: unmatchedBankTransactions, passed: unmatchedBankTransactions === 0 },
  ];
  return { periodId: period.id, periodName: period.name, status: period.status, checks, ready: period.status === AccountingPeriodStatus.OPEN && checks.every((check) => check.passed) };
}
