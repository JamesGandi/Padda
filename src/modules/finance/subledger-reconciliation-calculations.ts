import { Prisma } from "@prisma/client";

type ReconciliationDocument = {
  total: Prisma.Decimal;
  allocations: Array<{ amount: Prisma.Decimal }>;
};

type LedgerLine = { debit: Prisma.Decimal; credit: Prisma.Decimal };

export function calculateSubledgerControlBalance(input: {
  documents: ReconciliationDocument[];
  ledgerLines: LedgerLine[];
  normalBalance: "DEBIT" | "CREDIT";
}) {
  const zero = new Prisma.Decimal(0);
  const subledgerBalance = input.documents.reduce((documentTotal, document) => {
    const allocated = document.allocations.reduce((sum, allocation) => sum.plus(allocation.amount), zero);
    return documentTotal.plus(document.total.minus(allocated));
  }, zero);

  const ledgerBalance = input.ledgerLines.reduce((balance, line) => (
    input.normalBalance === "DEBIT"
      ? balance.plus(line.debit).minus(line.credit)
      : balance.plus(line.credit).minus(line.debit)
  ), zero);

  return {
    documentCount: input.documents.length,
    subledgerBalance,
    ledgerBalance,
    variance: subledgerBalance.minus(ledgerBalance),
    isReconciled: subledgerBalance.equals(ledgerBalance),
  };
}

export function assertCurrentSubledgerReconciliationDay(asOf: Date, now = new Date()) {
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) {
    throw new Error("Reconciliation date is invalid.");
  }
  if (asOf.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10)) {
    throw new Error("Historical reconciliation dates are temporarily unavailable. Payment allocations are not yet stored as immutable dated events; run this report for today until allocation history is implemented.");
  }
}
