import { Prisma } from "@prisma/client";

export type WithholdingLedgerLine = { debit: Prisma.Decimal; credit: Prisma.Decimal; postingDate: Date; sourceType: string | null };
export type WithholdingSubledgerPayment = { withholdingAmount: Prisma.Decimal; paidAt: Date; remittedBefore: Prisma.Decimal };
export type WithholdingSubledgerRemittance = { amount: Prisma.Decimal; paidAt: Date };

export function calculateWithholdingLiabilityReconciliation(input: {
  lines: WithholdingLedgerLine[];
  payments: WithholdingSubledgerPayment[];
  remittances: WithholdingSubledgerRemittance[];
  from: Date;
  to: Date;
}) {
  const zero = new Prisma.Decimal(0);
  const inRange = (date: Date) => date >= input.from && date <= input.to;
  const openingLedgerBalance = input.lines.filter((line) => line.postingDate < input.from)
    .reduce((sum, line) => sum.plus(line.credit).minus(line.debit), zero);
  const periodLines = input.lines.filter((line) => inRange(line.postingDate));
  const ledgerMovement = periodLines.reduce((sum, line) => sum.plus(line.credit).minus(line.debit), zero);
  const ledgerDeductions = periodLines.filter((line) => line.sourceType === "SUPPLIER_PAYMENT")
    .reduce((sum, line) => sum.plus(line.credit).minus(line.debit), zero);
  const ledgerRemittances = periodLines.filter((line) => line.sourceType === "WITHHOLDING_REMITTANCE")
    .reduce((sum, line) => sum.plus(line.debit).minus(line.credit), zero);
  const expectedMovement = ledgerDeductions.minus(ledgerRemittances);
  const movementVariance = ledgerMovement.minus(expectedMovement);
  const openingSubledgerBalance = input.payments.filter((payment) => payment.paidAt < input.from)
    .reduce((sum, payment) => sum.plus(payment.withholdingAmount).minus(payment.remittedBefore), zero);
  const periodSubledgerDeductions = input.payments.filter((payment) => inRange(payment.paidAt))
    .reduce((sum, payment) => sum.plus(payment.withholdingAmount), zero);
  const periodSubledgerRemittances = input.remittances.filter((remittance) => inRange(remittance.paidAt))
    .reduce((sum, remittance) => sum.plus(remittance.amount), zero);
  const subledgerMovement = periodSubledgerDeductions.minus(periodSubledgerRemittances);
  const closingLedgerBalance = openingLedgerBalance.plus(ledgerMovement);
  const closingSubledgerBalance = openingSubledgerBalance.plus(subledgerMovement);
  return {
    openingLedgerBalance,
    ledgerDeductions,
    ledgerRemittances,
    ledgerMovement,
    expectedMovement,
    movementVariance,
    closingLedgerBalance,
    openingSubledgerBalance,
    subledgerDeductions: periodSubledgerDeductions,
    subledgerRemittances: periodSubledgerRemittances,
    subledgerMovement,
    closingSubledgerBalance,
    closingBalanceVariance: closingLedgerBalance.minus(closingSubledgerBalance),
    isReconciled: movementVariance.isZero() && closingLedgerBalance.equals(closingSubledgerBalance),
  };
}
