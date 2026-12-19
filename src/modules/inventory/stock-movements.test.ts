import { describe, expect, it } from "vitest";
import { Prisma, StockMovementType } from "@prisma/client";
import { calculateStockVariance, signedQuantity } from "./stock-movements";

describe("stock ledger arithmetic", () => {
  it.each([
    [StockMovementType.RECEIPT, "12.5000", "12.5000"],
    [StockMovementType.ADJUSTMENT_IN, "2.25", "2.25"],
    [StockMovementType.TRANSFER_IN, "3", "3"],
    [StockMovementType.ISSUE, "4.5", "-4.5"],
    [StockMovementType.ADJUSTMENT_OUT, "1.25", "-1.25"],
    [StockMovementType.TRANSFER_OUT, "2", "-2"],
  ] as const)("applies the correct sign to %s", (type, quantity, expected) => {
    const result = signedQuantity(type, new Prisma.Decimal(quantity));
    expect(result.equals(new Prisma.Decimal(expected))).toBe(true);
  });

  it("rejects an unsupported movement type", () => {
    expect(() =>
      signedQuantity("UNKNOWN" as StockMovementType, new Prisma.Decimal("1")),
    ).toThrow("Unsupported stock movement type.");
  });

  it("calculates a positive variance when the physical count is higher", () => {
    const variance = calculateStockVariance(
      new Prisma.Decimal("8.25"),
      new Prisma.Decimal("10.5"),
    );
    expect(variance.equals(new Prisma.Decimal("2.25"))).toBe(true);
  });

  it("calculates a negative variance when the physical count is lower", () => {
    const variance = calculateStockVariance(
      new Prisma.Decimal("10"),
      new Prisma.Decimal("7.75"),
    );
    expect(variance.equals(new Prisma.Decimal("-2.25"))).toBe(true);
  });

  it("returns zero variance when the count matches the ledger", () => {
    const variance = calculateStockVariance(
      new Prisma.Decimal("6.125"),
      new Prisma.Decimal("6.125"),
    );
    expect(variance.isZero()).toBe(true);
  });
});
