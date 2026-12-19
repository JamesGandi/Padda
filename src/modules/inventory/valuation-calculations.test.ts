import { describe, expect, it } from "vitest";
import { InventoryCostingMethod, Prisma } from "@prisma/client";
import { valueIssue, valueReceipt } from "./valuation-calculations";

const d = (value: string) => new Prisma.Decimal(value);
const emptyAverage = { quantity: d("0"), inventoryValue: d("0") };

describe("inventory valuation calculations", () => {
  it("values FIFO receipts as new cost layers", () => {
    const result = valueReceipt({
      method: InventoryCostingMethod.FIFO,
      layers: [],
      movingAverage: emptyAverage,
      layerId: "receipt-1",
      quantity: d("4"),
      unitCost: d("12.50"),
    });
    expect(result.valueDelta.toString()).toBe("50");
    expect(result.fifoLayers).toHaveLength(1);
    expect(result.fifoLayers[0].remainingQuantity.toString()).toBe("4");
  });

  it("values weighted-average receipts by increasing the pool value", () => {
    const result = valueReceipt({
      method: InventoryCostingMethod.WEIGHTED_AVERAGE,
      layers: [],
      movingAverage: { quantity: d("10"), inventoryValue: d("100") },
      layerId: "unused",
      quantity: d("5"),
      unitCost: d("20"),
    });
    expect(result.valueDelta.toString()).toBe("100");
    expect(result.movingAverage.quantity.toString()).toBe("15");
    expect(result.movingAverage.inventoryValue.toString()).toBe("200");
    expect(result.movingAverage.averageUnitCost.toString()).toBe("13.333333333333333333");
  });

  it("values FIFO issues and preserves the layer allocations", () => {
    const result = valueIssue({
      method: InventoryCostingMethod.FIFO,
      layers: [
        { id: "old", remainingQuantity: d("3"), unitCost: d("10") },
        { id: "new", remainingQuantity: d("4"), unitCost: d("15") },
      ],
      movingAverage: emptyAverage,
      quantity: d("5"),
    });
    expect(result.valueDelta.toString()).toBe("-60");
    expect(result.allocations.map((x) => x.quantity.toString())).toEqual(["3", "2"]);
    expect(result.fifoLayers.map((x) => x.remainingQuantity.toString())).toEqual(["0", "2"]);
  });

  it("values weighted-average issues and clears value when fully depleted", () => {
    const result = valueIssue({
      method: InventoryCostingMethod.WEIGHTED_AVERAGE,
      layers: [],
      movingAverage: { quantity: d("5"), inventoryValue: d("42.50") },
      quantity: d("5"),
    });
    expect(result.valueDelta.toString()).toBe("-42.5");
    expect(result.movingAverage.quantity.toString()).toBe("0");
    expect(result.movingAverage.inventoryValue.toString()).toBe("0");
  });

  it("rejects issues beyond available FIFO stock", () => {
    expect(() => valueIssue({
      method: InventoryCostingMethod.FIFO,
      layers: [{ id: "layer", remainingQuantity: d("1"), unitCost: d("2") }],
      movingAverage: emptyAverage,
      quantity: d("2"),
    })).toThrow("Insufficient FIFO stock");
  });

  it("preserves the remaining weighted-average carrying value after a partial issue", () => {
    const result = valueIssue({
      method: InventoryCostingMethod.WEIGHTED_AVERAGE,
      layers: [],
      movingAverage: { quantity: d("8"), inventoryValue: d("100") },
      quantity: d("3"),
    });
    expect(result.quantityDelta.toString()).toBe("-3");
    expect(result.valueDelta.toString()).toBe("-37.5");
    expect(result.movingAverage.quantity.toString()).toBe("5");
    expect(result.movingAverage.inventoryValue.toString()).toBe("62.5");
  });

  it("can receive transferred FIFO cost without changing the original unit cost", () => {
    const result = valueReceipt({
      method: InventoryCostingMethod.FIFO,
      layers: [],
      movingAverage: emptyAverage,
      layerId: "transfer-in",
      quantity: d("2.5"),
      unitCost: d("17.25"),
    });
    expect(result.valueDelta.toString()).toBe("43.125");
    expect(result.fifoLayers[0].unitCost.toString()).toBe("17.25");
  });

});
