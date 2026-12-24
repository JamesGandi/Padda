import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

export async function findBankTransactionMatchCandidates(tenant: TenantContext, bankTransactionId: string) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const transaction = await prisma.bankTransaction.findFirst({
    where: { id: bankTransactionId, organizationId: tenant.organizationId },
    include: { bankAccount: { select: { accountId: true, currency: true } } },
  });
  if (!transaction) throw new Error("Bank statement transaction not found.");
  if (transaction.status !== "UNMATCHED") throw new Error("Only unmatched statement transactions can be matched.");
  const sharedLedgerAccount = await prisma.bankAccount.findFirst({ where: { organizationId: tenant.organizationId, accountId: transaction.bankAccount.accountId, id: { not: transaction.bankAccountId } }, select: { id: true } });
  if (sharedLedgerAccount) throw new Error("This ledger asset account is linked to multiple bank accounts. Assign a distinct GL asset account to each bank account before matching.");
  const start = new Date(transaction.transactionDate);
  start.setUTCDate(start.getUTCDate() - 3);
  const end = new Date(transaction.transactionDate);
  end.setUTCDate(end.getUTCDate() + 3);
  const debit = transaction.direction === "CREDIT" ? transaction.amount : new Prisma.Decimal(0);
  const credit = transaction.direction === "DEBIT" ? transaction.amount : new Prisma.Decimal(0);
  const candidates = await prisma.journalEntryLine.findMany({
    where: {
      organizationId: tenant.organizationId,
      accountId: transaction.bankAccount.accountId,
      debit,
      credit,
      bankTransaction: null,
      journalEntry: {
        status: "POSTED",
        currency: transaction.bankAccount.currency,
        postingDate: { gte: start, lte: end },
      },
    },
    include: {
      journalEntry: { select: { id: true, journalNumber: true, description: true, postingDate: true, currency: true } },
    },
    orderBy: [{ journalEntry: { postingDate: "desc" } }, { lineNumber: "asc" }],
    take: 25,
  });
  return candidates.map((line) => ({
    id: line.id,
    journalEntryId: line.journalEntry.id,
    journalNumber: line.journalEntry.journalNumber,
    description: line.journalEntry.description,
    postingDate: line.journalEntry.postingDate,
    amount: transaction.amount.toString(),
    direction: transaction.direction,
  }));
}

export async function matchBankTransactionToLedgerLine(tenant: TenantContext, bankTransactionId: string, journalEntryLineId: string) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  try {
    return await prisma.$transaction(async (tx) => {
      const transaction = await tx.bankTransaction.findFirst({
        where: { id: bankTransactionId, organizationId: tenant.organizationId },
        include: { bankAccount: { select: { accountId: true, currency: true } } },
      });
      if (!transaction) throw new Error("Bank statement transaction not found.");
      if (transaction.status !== "UNMATCHED" || transaction.matchedJournalEntryLineId) throw new Error("This statement transaction has already been matched.");
      const sharedLedgerAccount = await tx.bankAccount.findFirst({ where: { organizationId: tenant.organizationId, accountId: transaction.bankAccount.accountId, id: { not: transaction.bankAccountId } }, select: { id: true } });
      if (sharedLedgerAccount) throw new Error("This ledger asset account is linked to multiple bank accounts. Assign a distinct GL asset account to each bank account before matching.");
      const dateStart = new Date(transaction.transactionDate);
      dateStart.setUTCDate(dateStart.getUTCDate() - 3);
      const dateEnd = new Date(transaction.transactionDate);
      dateEnd.setUTCDate(dateEnd.getUTCDate() + 3);
      const line = await tx.journalEntryLine.findFirst({
        where: {
          id: journalEntryLineId,
          organizationId: tenant.organizationId,
          accountId: transaction.bankAccount.accountId,
          bankTransaction: null,
          debit: transaction.direction === "CREDIT" ? transaction.amount : new Prisma.Decimal(0),
          credit: transaction.direction === "DEBIT" ? transaction.amount : new Prisma.Decimal(0),
          journalEntry: { status: "POSTED", currency: transaction.bankAccount.currency, postingDate: { gte: dateStart, lte: dateEnd } },
        },
        include: { journalEntry: { select: { id: true, journalNumber: true, postingDate: true } } },
      });
      if (!line) throw new Error("Selected ledger line does not match this bank transaction.");
      const updated = await tx.bankTransaction.updateMany({
        where: { id: transaction.id, organizationId: tenant.organizationId, status: "UNMATCHED", matchedJournalEntryLineId: null },
        data: { status: "MATCHED", matchedJournalEntryLineId: line.id, matchedAt: new Date() },
      });
      if (updated.count !== 1) throw new Error("Statement transaction was changed by another request. Refresh and retry.");
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.bank_transaction.matched",
          entityType: "BankTransaction",
          entityId: transaction.id,
          metadata: { journalEntryId: line.journalEntry.id, journalNumber: line.journalEntry.journalNumber, journalEntryLineId: line.id },
        },
      });
      return { bankTransactionId: transaction.id, journalEntryLineId: line.id, journalNumber: line.journalEntry.journalNumber, status: "MATCHED" };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("That ledger line has already been matched to another bank transaction.");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new Error("Matching conflicted with another update. Refresh and retry.");
    throw error;
  }
}


function parseCalendarDate(value: string, endOfDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Reconciliation dates must be real calendar dates in YYYY-MM-DD format.");
  const parsed = new Date(value + (endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Reconciliation dates must be real calendar dates in YYYY-MM-DD format.");
  }
  return parsed;
}

export async function createBankReconciliation(tenant: TenantContext, input: {
  bankAccountId: string; periodStart: string; periodEnd: string; openingBalance: string; closingBalance: string;
}) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const start = parseCalendarDate(input.periodStart);
  const end = parseCalendarDate(input.periodEnd, true);
  const opening = new Prisma.Decimal(input.openingBalance);
  const closing = new Prisma.Decimal(input.closingBalance);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) throw new Error("Enter a valid reconciliation date range.");
  if (!opening.isFinite() || !closing.isFinite() || opening.isNegative() || closing.isNegative() || opening.decimalPlaces() > 4 || closing.decimalPlaces() > 4) throw new Error("Enter valid non-negative statement balances with no more than four decimal places.");
  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findFirst({ where: { id: input.bankAccountId, organizationId: tenant.organizationId, isActive: true } });
    if (!account) throw new Error("Active bank account not found.");
    const overlap = await tx.bankReconciliation.findFirst({
      where: { organizationId: tenant.organizationId, bankAccountId: account.id, periodStart: { lte: end }, periodEnd: { gte: start } },
      select: { id: true },
    });
    if (overlap) throw new Error("A reconciliation session already exists for an overlapping period.");
    const rows = await tx.bankTransaction.findMany({
      where: { organizationId: tenant.organizationId, bankAccountId: account.id, transactionDate: { gte: start, lte: end } },
      select: { id: true, reconciliationId: true },
    });
    if (rows.some((row) => row.reconciliationId !== null)) throw new Error("One or more statement rows already belong to a reconciliation.");
    const session = await tx.bankReconciliation.create({
      data: { organizationId: tenant.organizationId, bankAccountId: account.id, periodStart: start, periodEnd: end, openingBalance: opening, closingBalance: closing },
    });
    if (rows.length) {
      const attached = await tx.bankTransaction.updateMany({
        where: { organizationId: tenant.organizationId, bankAccountId: account.id, id: { in: rows.map((row) => row.id) }, reconciliationId: null },
        data: { reconciliationId: session.id },
      });
      if (attached.count !== rows.length) throw new Error("Statement rows changed while creating the reconciliation. Refresh and retry.");
    }
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.bank_reconciliation.created", entityType: "BankReconciliation", entityId: session.id, metadata: { bankAccountId: account.id, periodStart: start.toISOString(), periodEnd: end.toISOString(), transactionCount: rows.length } },
    });
    return { ...session, transactionCount: rows.length };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function completeBankReconciliation(tenant: TenantContext, reconciliationId: string) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  return prisma.$transaction(async (tx) => {
    const session = await tx.bankReconciliation.findFirst({
      where: { id: reconciliationId, organizationId: tenant.organizationId },
      include: { bankAccount: { select: { accountId: true, currency: true } }, transactions: { select: { id: true, amount: true, direction: true, status: true } } },
    });
    if (!session) throw new Error("Reconciliation session not found.");
    if (session.status !== "OPEN") throw new Error("Reconciliation session is already completed.");
    const unresolved = session.transactions.filter((row) => row.status !== "MATCHED");
    if (unresolved.length) throw new Error("All statement transactions must be matched before completion.");
    const unmatchedLedgerLineCount = await tx.journalEntryLine.count({
      where: {
        organizationId: tenant.organizationId,
        accountId: session.bankAccount.accountId,
        bankTransaction: null,
        journalEntry: {
          status: "POSTED",
          currency: session.bankAccount.currency,
          postingDate: { gte: session.periodStart, lte: session.periodEnd },
        },
      },
    });
    if (unmatchedLedgerLineCount > 0) throw new Error("All posted bank-ledger entries must be matched to statement rows before completion.");
    const net = session.transactions.reduce((sum, row) => row.direction === "CREDIT" ? sum.plus(row.amount) : sum.minus(row.amount), new Prisma.Decimal(0));
    const calculatedClosing = session.openingBalance.plus(net);
    if (!calculatedClosing.equals(session.closingBalance)) throw new Error("Statement closing balance does not equal opening balance plus imported transactions.");
    const updated = await tx.bankReconciliation.updateMany({
      where: { id: session.id, organizationId: tenant.organizationId, status: "OPEN" },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    if (updated.count !== 1) throw new Error("Reconciliation session changed. Refresh and retry.");
    await tx.bankTransaction.updateMany({
      where: { organizationId: tenant.organizationId, reconciliationId: session.id, status: "MATCHED" },
      data: { reconciledAt: new Date() },
    });
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.bank_reconciliation.completed", entityType: "BankReconciliation", entityId: session.id, metadata: { transactionCount: session.transactions.length, openingBalance: session.openingBalance.toString(), closingBalance: session.closingBalance.toString() } },
    });
    return { id: session.id, status: "COMPLETED", transactionCount: session.transactions.length, closingBalance: calculatedClosing.toString() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listBankReconciliations(tenant: TenantContext, bankAccountId: string) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.bankReconciliation.findMany({
    where: { organizationId: tenant.organizationId, bankAccountId },
    include: { _count: { select: { transactions: true } } },
    orderBy: [{ periodEnd: "desc" }, { createdAt: "desc" }],
    take: 50,
  });
}


/**
 * Ledger-side review for a reconciliation period. These posted bank-account
 * lines have no linked statement row and may indicate missing imports,
 * timing differences, or an incorrectly posted bank entry.
 */
export async function findUnmatchedBankLedgerLines(tenant: TenantContext, reconciliationId: string) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const session = await prisma.bankReconciliation.findFirst({
    where: { id: reconciliationId, organizationId: tenant.organizationId },
    include: { bankAccount: { select: { accountId: true, currency: true } } },
  });
  if (!session) throw new Error("Reconciliation session not found.");
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      organizationId: tenant.organizationId,
      accountId: session.bankAccount.accountId,
      bankTransaction: null,
      journalEntry: {
        status: "POSTED",
        currency: session.bankAccount.currency,
        postingDate: { gte: session.periodStart, lte: session.periodEnd },
      },
    },
    include: {
      journalEntry: { select: { journalNumber: true, description: true, postingDate: true } },
    },
    orderBy: [{ journalEntry: { postingDate: "asc" } }, { lineNumber: "asc" }],
  });
  return lines.map((line) => ({
    id: line.id,
    journalNumber: line.journalEntry.journalNumber,
    description: line.journalEntry.description,
    postingDate: line.journalEntry.postingDate,
    debit: line.debit.toString(),
    credit: line.credit.toString(),
  }));
}
