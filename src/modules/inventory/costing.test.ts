import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import {
  addFifoLayer,
  consumeFifo,
  issueAtMovingAverage,
  receiveAtMovingAverage,
  type CostLayer,
} from "./costing";

const d = (value: string) => new Prisma.Decimal(value);

describe("FIFO costing", () => {
  it("consumes oldest cost layers first and calculates total issue cost", () => {
    const layers: CostLayer[] = [
      { id: "receipt-1", remainingQuantity: d("5"), unitCost: d("10") },
      { id: "receipt-2", remainingQuantity: d("8"), unitCost: d("12") },
    ];

    const result = consumeFifo(layers, d("7"));

    expect(result.allocations.map((item) => [item.layerId, item.quantity.toString()]))
      .toEqual([["receipt-1", "5"], ["receipt-2", "2"]]);
    expect(result.totalCost.equals(d("74"))).toBe(true);
    expect(result.layers.map((item) => item.remainingQuantity.toString()))
      .toEqual(["0", "6"]);
    expect(layers[0].remainingQuantity.equals(d("5"))).toBe(true);
  });

  it("rejects consumption greater than available layers", () => {
    expect(() => consumeFifo([
      { id: "r1", remainingQuantity: d("2"), unitCost: d("4") },
    ], d("3"))).toThrow("Insufficient FIFO stock");
  });

  it("rejects duplicate layer identifiers", () => {
    const layer = { id: "r1", remainingQuantity: d("1"), unitCost: d("4") };
    expect(() => addFifoLayer([layer], layer)).toThrow("unique");
  });
});

describe("moving weighted-average costing", () => {
  it("recalculates average cost when a receipt arrives at a different price", () => {
    const first = receiveAtMovingAverage(
      { quantity: d("0"), inventoryValue: d("0") }, d("10"), d("5"),
    );
    const second = receiveAtMovingAverage(
      first, d("10"), d("7"),
    );

    expect(second.quantity.equals(d("20"))).toBe(true);
    expect(second.inventoryValue.equals(d("120"))).toBe(true);
    expect(second.averageUnitCost.equals(d("6"))).toBe(true);
  });

  it("issues at the current average and preserves remaining carrying value", () => {
    const state = receiveAtMovingAverage(
      { quantity: d("0"), inventoryValue: d("0") }, d("10"), d("6"),
    );
    const result = issueAtMovingAverage(state, d("4"));

    expect(result.issueUnitCost.equals(d("6"))).toBe(true);
    expect(result.issueValue.equals(d("24"))).toBe(true);
    expect(result.quantity.equals(d("6"))).toBe(true);
    expect(result.inventoryValue.equals(d("36"))).toBe(true);
  });

  it("clears residual rounding value when all remaining stock is issued", () => {
    const state = { quantity: d("3"), inventoryValue: d("10") };
    const result = issueAtMovingAverage(state, d("3"));

    expect(result.quantity.isZero()).toBe(true);
    expect(result.inventoryValue.isZero()).toBe(true);
    expect(result.issueValue.equals(d("10"))).toBe(true);
  });

  it("rejects issues that exceed available stock", () => {
    expect(() => issueAtMovingAverage(
      { quantity: d("2"), inventoryValue: d("10") }, d("2.1"),
    )).toThrow("Insufficient moving-average stock");
  });
});
