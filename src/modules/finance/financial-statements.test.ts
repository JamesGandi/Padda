import { describe, expect, it } from "vitest";
import { AccountType, Prisma } from "@prisma/client";
import { calculateFinancialStatements } from "./financial-statements";

const d = (value: string) => new Prisma.Decimal(value);
const from = new Date("2026-01-01T00:00:00.000Z");
const to = new Date("2026-12-31T23:59:59.999Z");
const accounts = [
  { id: "cash", code: "1000", name: "Cash", type: AccountType.ASSET },
  { id: "payable", code: "2000", name: "Payables", type: AccountType.LIABILITY },
  { id: "capital", code: "3000", name: "Capital", type: AccountType.EQUITY },
  { id: "sales", code: "4000", name: "Sales", type: AccountType.REVENUE },
  { id: "cost", code: "5000", name: "Operating costs", type: AccountType.EXPENSE },
];

describe("financial statements", () => {
  it("calculates the income statement and balances the balance sheet with unclosed earnings", () => {
    const statements = calculateFinancialStatements(accounts, [
      { accountId: "cash", debit: d("1500"), credit: d("0"), postingDate: new Date("2026-03-01T00:00:00Z") },
      { accountId: "capital", debit: d("0"), credit: d("1000"), postingDate: new Date("2026-03-01T00:00:00Z") },
      { accountId: "sales", debit: d("0"), credit: d("800"), postingDate: new Date("2026-04-01T00:00:00Z") },
      { accountId: "cost", debit: d("300"), credit: d("0"), postingDate: new Date("2026-04-02T00:00:00Z") },
    ], from, to, "NGN");

    expect(statements.totalRevenue.toFixed(2)).toBe("800.00");
    expect(statements.totalExpenses.toFixed(2)).toBe("300.00");
    expect(statements.periodProfit.toFixed(2)).toBe("500.00");
    expect(statements.totalAssets.toFixed(2)).toBe("1500.00");
    expect(statements.equityIncludingEarnings.toFixed(2)).toBe("1500.00");
    expect(statements.balanceSheetDifference.toFixed(2)).toBe("0.00");
  });

  it("excludes activity outside the selected income-statement period but retains it on the balance sheet", () => {
    const statements = calculateFinancialStatements(accounts, [
      { accountId: "cash", debit: d("1000"), credit: d("0"), postingDate: new Date("2025-06-01T00:00:00Z") },
      { accountId: "capital", debit: d("0"), credit: d("1000"), postingDate: new Date("2025-06-01T00:00:00Z") },
      { accountId: "sales", debit: d("0"), credit: d("200"), postingDate: new Date("2025-06-01T00:00:00Z") },
    ], from, to, "NGN");

    expect(statements.totalRevenue.toFixed(2)).toBe("0.00");
    expect(statements.totalAssets.toFixed(2)).toBe("1000.00");
    expect(statements.unclosedEarnings.toFixed(2)).toBe("200.00");
    expect(statements.balanceSheetDifference.toFixed(2)).toBe("0.00");
  });
});
