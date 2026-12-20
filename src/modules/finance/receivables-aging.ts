import { Prisma } from "@prisma/client";

export type ReceivableAgingBucket = "CURRENT" | "1_30" | "31_60" | "61_90" | "90_PLUS" | "SETTLED";

export function calculateReceivableAging(input: {
  outstandingAmount: Prisma.Decimal;
  dueDate: Date | null;
  asOf?: Date;
}) {
  const zero = new Prisma.Decimal(0);
  if (input.outstandingAmount.lte(0)) {
    return { daysPastDue: 0, bucket: "SETTLED" as const };
  }
  if (!input.dueDate) {
    return { daysPastDue: 0, bucket: "CURRENT" as const };
  }
  const asOf = input.asOf ?? new Date();
  if (!Number.isFinite(asOf.getTime()) || !Number.isFinite(input.dueDate.getTime())) {
    throw new Error("Receivables aging dates must be valid.");
  }
  const due = Date.UTC(input.dueDate.getUTCFullYear(), input.dueDate.getUTCMonth(), input.dueDate.getUTCDate());
  const today = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  const daysPastDue = Math.max(0, Math.floor((today - due) / 86_400_000));
  if (daysPastDue === 0) return { daysPastDue, bucket: "CURRENT" as const };
  if (daysPastDue <= 30) return { daysPastDue, bucket: "1_30" as const };
  if (daysPastDue <= 60) return { daysPastDue, bucket: "31_60" as const };
  if (daysPastDue <= 90) return { daysPastDue, bucket: "61_90" as const };
  return { daysPastDue, bucket: "90_PLUS" as const };
}

export function summarizeReceivablesAging<T extends {
  currency: string;
  outstandingAmount: Prisma.Decimal;
  agingBucket: ReceivableAgingBucket;
}>(invoices: T[]) {
  const summaries = new Map<string, {
    currency: string;
    current: Prisma.Decimal;
    days1To30: Prisma.Decimal;
    days31To60: Prisma.Decimal;
    days61To90: Prisma.Decimal;
    over90Days: Prisma.Decimal;
    totalOutstanding: Prisma.Decimal;
  }>();
  for (const invoice of invoices) {
    const summary = summaries.get(invoice.currency) ?? {
      currency: invoice.currency,
      current: new Prisma.Decimal(0),
      days1To30: new Prisma.Decimal(0),
      days31To60: new Prisma.Decimal(0),
      days61To90: new Prisma.Decimal(0),
      over90Days: new Prisma.Decimal(0),
      totalOutstanding: new Prisma.Decimal(0),
    };
    summary.totalOutstanding = summary.totalOutstanding.plus(invoice.outstandingAmount);
    if (invoice.agingBucket === "CURRENT") summary.current = summary.current.plus(invoice.outstandingAmount);
    if (invoice.agingBucket === "1_30") summary.days1To30 = summary.days1To30.plus(invoice.outstandingAmount);
    if (invoice.agingBucket === "31_60") summary.days31To60 = summary.days31To60.plus(invoice.outstandingAmount);
    if (invoice.agingBucket === "61_90") summary.days61To90 = summary.days61To90.plus(invoice.outstandingAmount);
    if (invoice.agingBucket === "90_PLUS") summary.over90Days = summary.over90Days.plus(invoice.outstandingAmount);
    summaries.set(invoice.currency, summary);
  }
  return [...summaries.values()];
}
