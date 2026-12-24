import { Prisma } from "@prisma/client";

export function calculateInventoryControlBalance(input: {
  valuationEntries: Array<{ valueDelta: Prisma.Decimal }>;
  valuationEntryCount?: number;
  ledgerLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>;
}) {
  const zero = new Prisma.Decimal(0);
  const subledgerBalance = input.valuationEntries.reduce((sum, entry) => sum.plus(entry.valueDelta), zero);
  const ledgerBalance = input.ledgerLines.reduce((sum, line) => sum.plus(line.debit).minus(line.credit), zero);
  return {
    valuationEntryCount: input.valuationEntryCount ?? input.valuationEntries.length,
    subledgerBalance,
    ledgerBalance,
    variance: subledgerBalance.minus(ledgerBalance),
    isReconciled: subledgerBalance.equals(ledgerBalance),
  };
}
