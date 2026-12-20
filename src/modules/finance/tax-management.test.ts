import { describe, expect, it } from "vitest";
import { calculateTax } from "./tax-calculations";

describe("calculateTax", () => {
  it("calculates exclusive tax using decimal arithmetic", () => {
    const result = calculateTax({ amount: "1000.00", rate: "7.5" });
    expect(result.net.toFixed(4)).toBe("1000.0000");
    expect(result.tax.toFixed(4)).toBe("75.0000");
    expect(result.gross.toFixed(4)).toBe("1075.0000");
  });

  it("extracts tax from an inclusive amount", () => {
    const result = calculateTax({ amount: "1075", rate: "7.5", inclusive: true });
    expect(result.net.toFixed(4)).toBe("1000.0000");
    expect(result.tax.toFixed(4)).toBe("75.0000");
    expect(result.gross.toFixed(4)).toBe("1075.0000");
  });

  it("handles zero-rated transactions", () => {
    const result = calculateTax({ amount: "25.50", rate: "0" });
    expect(result.tax.toFixed(4)).toBe("0.0000");
    expect(result.gross.toFixed(4)).toBe("25.5000");
  });

  it("rejects negative amounts and out-of-range rates", () => {
    expect(() => calculateTax({ amount: "-1", rate: "5" })).toThrow(/non-negative/);
    expect(() => calculateTax({ amount: "10", rate: "100.01" })).toThrow(/between 0 and 100/);
  });

  it("rejects excess precision instead of silently rounding the input", () => {
    expect(() => calculateTax({ amount: "1.00001", rate: "5" })).toThrow(/four decimal places/);
    expect(() => calculateTax({ amount: "1", rate: "5.00001" })).toThrow(/four decimal places/);
  });
});
