import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { assertSubledgerReconciliationDate, calculateSubledgerControlBalance } from "./subledger-reconciliation-calculations";

const d = (value: string) => new Prisma.Decimal(value);

describe("calculateSubledgerControlBalance", () => {
  it("reconciles receivables after invoice allocations using the debit normal balance", () => {
    const result = calculateSubledgerControlBalance({
      documents: [
        { total: d("1200"), allocations: [{ amount: d("200") }, { amount: d("300") }] },
        { total: d("800"), allocations: [] },
      ],
      ledgerLines: [{ debit: d("2000"), credit: d("0") }, { debit: d("0"), credit: d("500") }],
      normalBalance: "DEBIT",
    });
    expect(result.documentCount).toBe(2);
    expect(result.subledgerBalance.toString()).toBe("1500");
    expect(result.ledgerBalance.toString()).toBe("1500");
    expect(result.variance.toString()).toBe("0");
    expect(result.isReconciled).toBe(true);
  });

  it("uses the credit normal balance for supplier payables", () => {
    const result = calculateSubledgerControlBalance({
      documents: [
        { total: d("900"), allocations: [{ amount: d("250") }] },
        { total: d("600"), allocations: [] },
      ],
      ledgerLines: [{ debit: d("250"), credit: d("1500") }],
      normalBalance: "CREDIT",
    });
    expect(result.subledgerBalance.toString()).toBe("1250");
    expect(result.ledgerBalance.toString()).toBe("1250");
    expect(result.isReconciled).toBe(true);
  });

  it("reports a non-zero variance instead of hiding an out-of-balance control account", () => {
    const result = calculateSubledgerControlBalance({
      documents: [{ total: d("100"), allocations: [] }],
      ledgerLines: [{ debit: d("90"), credit: d("0") }],
      normalBalance: "DEBIT",
    });
    expect(result.variance.toString()).toBe("10");
    expect(result.isReconciled).toBe(false);
  });

  it("keeps exact decimal arithmetic", () => {
    const result = calculateSubledgerControlBalance({
      documents: [{ total: d("0.3"), allocations: [{ amount: d("0.1") }] }],
      ledgerLines: [{ debit: d("0.2"), credit: d("0") }],
      normalBalance: "DEBIT",
    });
    expect(result.variance.toString()).toBe("0");
    expect(result.isReconciled).toBe(true);
  });
});

describe("assertSubledgerReconciliationDate", () => {
  const now = new Date("2026-12-24T12:00:00.000Z");
  const cutover = new Date("2026-12-20T15:30:00.000Z");

  it("allows the cutover date and later covered dates", () => {
    expect(() => assertSubledgerReconciliationDate(new Date("2026-12-20T00:00:00.000Z"), cutover, now)).not.toThrow();
    expect(() => assertSubledgerReconciliationDate(new Date("2026-12-24T00:00:00.000Z"), cutover, now)).not.toThrow();
  });

  it("rejects dates before the cutover boundary", () => {
    expect(() => assertSubledgerReconciliationDate(new Date("2026-12-19T00:00:00.000Z"), cutover, now))
      .toThrow(/available from 2026-12-20 onward/);
  });

  it("requires an initialized history cutover", () => {
    expect(() => assertSubledgerReconciliationDate(new Date("2026-12-24T00:00:00.000Z"), null, now))
      .toThrow(/Initialize immutable customer allocation event history/);
  });

  it("rejects future dates", () => {
    expect(() => assertSubledgerReconciliationDate(new Date("2026-12-25T00:00:00.000Z"), cutover, now))
      .toThrow(/Future reconciliation dates/);
  });
});
