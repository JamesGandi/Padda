import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { calculateInventoryControlBalance } from "./inventory-control-reconciliation-calculations";

const d = (value: string) => new Prisma.Decimal(value);

describe("calculateInventoryControlBalance", () => {
  it("reconciles valued inventory with debit-normal posted ledger balances", () => {
    const result = calculateInventoryControlBalance({
      valuationEntries: [{ valueDelta: d("125.25") }, { valueDelta: d("-20.10") }],
      ledgerLines: [{ debit: d("125.25"), credit: d("0") }, { debit: d("0"), credit: d("20.10") }],
    });
    expect(result.valuationEntryCount).toBe(2);
    expect(result.subledgerBalance.toString()).toBe("105.15");
    expect(result.ledgerBalance.toString()).toBe("105.15");
    expect(result.variance.toString()).toBe("0");
    expect(result.isReconciled).toBe(true);
  });

  it("reports a variance rather than concealing missing or excess ledger postings", () => {
    const result = calculateInventoryControlBalance({
      valuationEntries: [{ valueDelta: d("100") }],
      ledgerLines: [{ debit: d("90") , credit: d("0") }],
    });
    expect(result.variance.toString()).toBe("10");
    expect(result.isReconciled).toBe(false);
  });

  it("uses exact decimal arithmetic and supports a zero-balance inventory pool", () => {
    const result = calculateInventoryControlBalance({
      valuationEntries: [{ valueDelta: d("0.3") }, { valueDelta: d("-0.1") }],
      ledgerLines: [{ debit: d("0.2"), credit: d("0") }],
    });
    expect(result.variance.toString()).toBe("0");
    expect(result.isReconciled).toBe(true);
  });
});
