import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { calculateWithholdingLiabilityReconciliation } from "./withholding-reconciliation-calculations";

const decimal = (value: string) => new Prisma.Decimal(value);
const from = new Date("2026-12-01T00:00:00.000Z");
const to = new Date("2026-12-31T23:59:59.999Z");

describe("calculateWithholdingLiabilityReconciliation", () => {
  it("reconciles opening balance, deductions, remittances and closing liability", () => {
    const report = calculateWithholdingLiabilityReconciliation({
      from,
      to,
      lines: [
        { postingDate: new Date("2026-11-20T00:00:00.000Z"), sourceType: "SUPPLIER_PAYMENT", debit: decimal("0"), credit: decimal("100") },
        { postingDate: new Date("2026-12-05T00:00:00.000Z"), sourceType: "SUPPLIER_PAYMENT", debit: decimal("0"), credit: decimal("490") },
        { postingDate: new Date("2026-12-20T00:00:00.000Z"), sourceType: "WITHHOLDING_REMITTANCE", debit: decimal("200"), credit: decimal("0") },
      ],
      payments: [
        { paidAt: new Date("2026-11-20T00:00:00.000Z"), withholdingAmount: decimal("100"), remittedBefore: decimal("0") },
        { paidAt: new Date("2026-12-05T00:00:00.000Z"), withholdingAmount: decimal("490"), remittedBefore: decimal("0") },
      ],
      remittances: [{ paidAt: new Date("2026-12-20T00:00:00.000Z"), amount: decimal("200") }],
    });
    expect(report.openingLedgerBalance.toString()).toBe("100");
    expect(report.ledgerDeductions.toString()).toBe("490");
    expect(report.ledgerRemittances.toString()).toBe("200");
    expect(report.ledgerMovement.toString()).toBe("290");
    expect(report.closingLedgerBalance.toString()).toBe("390");
    expect(report.closingSubledgerBalance.toString()).toBe("390");
    expect(report.movementVariance.toString()).toBe("0");
    expect(report.closingBalanceVariance.toString()).toBe("0");
    expect(report.isReconciled).toBe(true);
  });

  it("surfaces ledger postings outside the supported withholding source workflows", () => {
    const report = calculateWithholdingLiabilityReconciliation({
      from,
      to,
      lines: [
        { postingDate: new Date("2026-12-05T00:00:00.000Z"), sourceType: "MANUAL_JOURNAL", debit: decimal("0"), credit: decimal("25") },
      ],
      payments: [],
      remittances: [],
    });
    expect(report.ledgerMovement.toString()).toBe("25");
    expect(report.expectedMovement.toString()).toBe("0");
    expect(report.movementVariance.toString()).toBe("25");
    expect(report.isReconciled).toBe(false);
  });

  it("keeps opening subledger remittances separate from current-period activity", () => {
    const report = calculateWithholdingLiabilityReconciliation({
      from,
      to,
      lines: [{ postingDate: new Date("2026-11-20T00:00:00.000Z"), sourceType: "SUPPLIER_PAYMENT", debit: decimal("0"), credit: decimal("500") }],
      payments: [{ paidAt: new Date("2026-11-20T00:00:00.000Z"), withholdingAmount: decimal("500"), remittedBefore: decimal("100") }],
      remittances: [],
    });
    expect(report.openingSubledgerBalance.toString()).toBe("400");
    expect(report.closingSubledgerBalance.toString()).toBe("400");
    expect(report.closingBalanceVariance.toString()).toBe("100");
    expect(report.isReconciled).toBe(false);
  });
});
