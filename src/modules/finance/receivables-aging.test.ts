import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { calculateReceivableAging, summarizeReceivablesAging } from "./receivables-aging";

const amount = (value: string) => new Prisma.Decimal(value);
const asOf = new Date("2026-12-20T18:00:00.000Z");

describe("receivables aging", () => {
  it("uses calendar days and places due-today invoices in current", () => {
    expect(calculateReceivableAging({ outstandingAmount: amount("100"), dueDate: new Date("2026-12-20T00:00:00.000Z"), asOf }))
      .toEqual({ daysPastDue: 0, bucket: "CURRENT" });
    expect(calculateReceivableAging({ outstandingAmount: amount("100"), dueDate: new Date("2026-12-19T00:00:00.000Z"), asOf }))
      .toEqual({ daysPastDue: 1, bucket: "1_30" });
  });

  it("covers all aging boundaries and missing due dates", () => {
    const bucket = (days: number) => calculateReceivableAging({
      outstandingAmount: amount("1"),
      dueDate: new Date(Date.UTC(2026, 11, 20 - days)),
      asOf,
    }).bucket;
    expect(bucket(30)).toBe("1_30");
    expect(bucket(31)).toBe("31_60");
    expect(bucket(60)).toBe("31_60");
    expect(bucket(61)).toBe("61_90");
    expect(bucket(90)).toBe("61_90");
    expect(bucket(91)).toBe("90_PLUS");
    expect(calculateReceivableAging({ outstandingAmount: amount("5"), dueDate: null, asOf }).bucket).toBe("CURRENT");
  });

  it("does not report settled or credit balances as overdue", () => {
    expect(calculateReceivableAging({ outstandingAmount: amount("0"), dueDate: new Date("2026-01-01"), asOf }))
      .toEqual({ daysPastDue: 0, bucket: "SETTLED" });
    expect(calculateReceivableAging({ outstandingAmount: amount("-10"), dueDate: new Date("2026-01-01"), asOf }).bucket).toBe("SETTLED");
  });

  it("summarizes aging by currency without combining currencies", () => {
    const summary = summarizeReceivablesAging([
      { currency: "NGN", outstandingAmount: amount("100"), agingBucket: "CURRENT" },
      { currency: "NGN", outstandingAmount: amount("25"), agingBucket: "31_60" },
      { currency: "USD", outstandingAmount: amount("10"), agingBucket: "90_PLUS" },
    ]);
    expect(summary).toHaveLength(2);
    expect(summary.find((item) => item.currency === "NGN")?.totalOutstanding.toString()).toBe("125");
    expect(summary.find((item) => item.currency === "USD")?.over90Days.toString()).toBe("10");
  });
});
