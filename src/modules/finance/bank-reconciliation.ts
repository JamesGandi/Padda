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
  const start = new Date(transaction.transactionDate);
  start.setDate(start.getDate() - 3);
  const end = new Date(transaction.transactionDate);
  end.setDate(end.getDate() + 3);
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
      const dateStart = new Date(transaction.transactionDate);
      dateStart.setDate(dateStart.getDate() - 3);
      const dateEnd = new Date(transaction.transactionDate);
      dateEnd.setDate(dateEnd.getDate() + 3);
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
