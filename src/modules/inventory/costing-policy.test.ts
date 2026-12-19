import { describe, expect, it } from "vitest";
import { InventoryCostingMethod } from "@prisma/client";
import { resolveCostingMethod } from "./costing-policy";

describe("inventory costing policy resolution", () => {
  it("uses the organization default when a product has no override", () => {
    expect(resolveCostingMethod(
      InventoryCostingMethod.WEIGHTED_AVERAGE,
      null,
    )).toBe(InventoryCostingMethod.WEIGHTED_AVERAGE);
  });

  it("uses the product override when one is configured", () => {
    expect(resolveCostingMethod(
      InventoryCostingMethod.WEIGHTED_AVERAGE,
      InventoryCostingMethod.FIFO,
    )).toBe(InventoryCostingMethod.FIFO);
  });
});
