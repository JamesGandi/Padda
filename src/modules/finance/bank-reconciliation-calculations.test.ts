import { describe, expect, it } from "vitest";
import { getBankMatchDateWindow } from "./bank-reconciliation-calculations";

describe("getBankMatchDateWindow", () => {
  it("uses a full UTC calendar-day window around the statement date", () => {
    const { start, end } = getBankMatchDateWindow(new Date("2026-12-24T00:00:00.000Z"));
    expect(start.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-27T23:59:59.999Z");
  });

  it("normalizes timestamps to their UTC calendar date", () => {
    const { start, end } = getBankMatchDateWindow(new Date("2026-12-24T23:30:00.000-05:00"));
    expect(start.toISOString()).toBe("2026-12-22T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-28T23:59:59.999Z");
  });

  it("rejects invalid dates", () => {
    expect(() => getBankMatchDateWindow(new Date("invalid"))).toThrow("Bank transaction date is invalid.");
  });
});
