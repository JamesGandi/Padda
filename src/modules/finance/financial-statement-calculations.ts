import { AccountType, Prisma } from "@prisma/client";

export type StatementAccount = { id: string; code: string; name: string; type: AccountType };
export type StatementLine = { accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal; postingDate: Date };
export type StatementRow = { accountId: string; code: string; name: string; amount: Prisma.Decimal };

const decimal = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const netFor = (type: AccountType, debit: Prisma.Decimal, credit: Prisma.Decimal) =>
  type === AccountType.ASSET || type === AccountType.EXPENSE ? debit.minus(credit) : credit.minus(debit);

/** Calculates management statements from posted ledger lines without floating-point arithmetic. */
export function calculateFinancialStatements(accounts: StatementAccount[], lines: StatementLine[], from: Date, to: Date, currency: string) {
  const balances = new Map<string, { debit: Prisma.Decimal; credit: Prisma.Decimal; periodDebit: Prisma.Decimal; periodCredit: Prisma.Decimal }>();
  for (const line of lines) {
    const current = balances.get(line.accountId) ?? { debit: decimal(0), credit: decimal(0), periodDebit: decimal(0), periodCredit: decimal(0) };
    current.debit = current.debit.plus(line.debit);
    current.credit = current.credit.plus(line.credit);
    if (line.postingDate >= from && line.postingDate <= to) {
      current.periodDebit = current.periodDebit.plus(line.debit);
      current.periodCredit = current.periodCredit.plus(line.credit);
    }
    balances.set(line.accountId, current);
  }
  const income: StatementRow[] = [], expenses: StatementRow[] = [], assets: StatementRow[] = [], liabilities: StatementRow[] = [], equity: StatementRow[] = [];
  let cumulativeRevenue = decimal(0), cumulativeExpenses = decimal(0);
  for (const account of accounts) {
    const balance = balances.get(account.id) ?? { debit: decimal(0), credit: decimal(0), periodDebit: decimal(0), periodCredit: decimal(0) };
    if (account.type === AccountType.REVENUE) {
      const amount = balance.periodCredit.minus(balance.periodDebit);
      cumulativeRevenue = cumulativeRevenue.plus(balance.credit.minus(balance.debit));
      if (!amount.isZero()) income.push({ accountId: account.id, code: account.code, name: account.name, amount });
    } else if (account.type === AccountType.EXPENSE) {
      const amount = balance.periodDebit.minus(balance.periodCredit);
      cumulativeExpenses = cumulativeExpenses.plus(balance.debit.minus(balance.credit));
      if (!amount.isZero()) expenses.push({ accountId: account.id, code: account.code, name: account.name, amount });
    } else {
      const amount = netFor(account.type, balance.debit, balance.credit);
      const target = account.type === AccountType.ASSET ? assets : account.type === AccountType.LIABILITY ? liabilities : equity;
      if (!amount.isZero()) target.push({ accountId: account.id, code: account.code, name: account.name, amount });
    }
  }
  const sum = (rows: StatementRow[]) => rows.reduce((total, row) => total.plus(row.amount), decimal(0));
  const totalRevenue = sum(income), totalExpenses = sum(expenses), totalAssets = sum(assets), totalLiabilities = sum(liabilities), totalEquity = sum(equity);
  const periodProfit = totalRevenue.minus(totalExpenses);
  const unclosedEarnings = cumulativeRevenue.minus(cumulativeExpenses);
  const equityIncludingEarnings = totalEquity.plus(unclosedEarnings);
  return { currency, from, to, income, expenses, assets, liabilities, equity, totalRevenue, totalExpenses, periodProfit, totalAssets, totalLiabilities, totalEquity, unclosedEarnings, equityIncludingEarnings, balanceSheetDifference: totalAssets.minus(totalLiabilities).minus(equityIncludingEarnings) };
}
