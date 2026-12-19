import "server-only";

import { AccountType, JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

type StatementAccount = { id: string; code: string; name: string; type: AccountType };
type StatementLine = { accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal; postingDate: Date };
type StatementRow = { accountId: string; code: string; name: string; amount: Prisma.Decimal };

function decimal(value: Prisma.Decimal.Value) {
  return new Prisma.Decimal(value);
}

function netFor(type: AccountType, debit: Prisma.Decimal, credit: Prisma.Decimal) {
  return type === AccountType.ASSET || type === AccountType.EXPENSE
    ? debit.minus(credit)
    : credit.minus(debit);
}

/** Pure statement calculation shared by the reporting service and its unit tests. */
export function calculateFinancialStatements(
  accounts: StatementAccount[],
  lines: StatementLine[],
  from: Date,
  to: Date,
  currency: string,
) {
  const balances = new Map<string, { debit: Prisma.Decimal; credit: Prisma.Decimal; periodDebit: Prisma.Decimal; periodCredit: Prisma.Decimal }>();
  for (const line of lines) {
    const current = balances.get(line.accountId) ?? {
      debit: decimal(0), credit: decimal(0), periodDebit: decimal(0), periodCredit: decimal(0),
    };
    current.debit = current.debit.plus(line.debit);
    current.credit = current.credit.plus(line.credit);
    if (line.postingDate >= from && line.postingDate <= to) {
      current.periodDebit = current.periodDebit.plus(line.debit);
      current.periodCredit = current.periodCredit.plus(line.credit);
    }
    balances.set(line.accountId, current);
  }

  const income: StatementRow[] = [];
  const expenses: StatementRow[] = [];
  const assets: StatementRow[] = [];
  const liabilities: StatementRow[] = [];
  const equity: StatementRow[] = [];
  let cumulativeRevenue = decimal(0);
  let cumulativeExpenses = decimal(0);

  for (const account of accounts) {
    const balance = balances.get(account.id) ?? {
      debit: decimal(0), credit: decimal(0), periodDebit: decimal(0), periodCredit: decimal(0),
    };
    if (account.type === AccountType.REVENUE) {
      const amount = balance.periodCredit.minus(balance.periodDebit);
      const cumulative = balance.credit.minus(balance.debit);
      cumulativeRevenue = cumulativeRevenue.plus(cumulative);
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

  const totalRevenue = income.reduce((sum, row) => sum.plus(row.amount), decimal(0));
  const totalExpenses = expenses.reduce((sum, row) => sum.plus(row.amount), decimal(0));
  const totalAssets = assets.reduce((sum, row) => sum.plus(row.amount), decimal(0));
  const totalLiabilities = liabilities.reduce((sum, row) => sum.plus(row.amount), decimal(0));
  const totalEquity = equity.reduce((sum, row) => sum.plus(row.amount), decimal(0));
  const periodProfit = totalRevenue.minus(totalExpenses);
  const unclosedEarnings = cumulativeRevenue.minus(cumulativeExpenses);
  const equityIncludingEarnings = totalEquity.plus(unclosedEarnings);
  return {
    currency, from, to, income, expenses, assets, liabilities, equity,
    totalRevenue, totalExpenses, periodProfit, totalAssets, totalLiabilities,
    totalEquity, unclosedEarnings, equityIncludingEarnings,
    balanceSheetDifference: totalAssets.minus(totalLiabilities).minus(equityIncludingEarnings),
  };
}

export async function getFinancialStatements(
  tenant: TenantContext,
  input: { from: Date; to: Date; currency?: string },
) {
  assertPermission(tenant, PERMISSIONS.reportsRead);
  if (!Number.isFinite(input.from.getTime()) || !Number.isFinite(input.to.getTime()) || input.from > input.to) {
    throw new Error("Financial statement date range is invalid.");
  }
  const currency = (input.currency ?? "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Report currency must be a three-letter ISO currency code.");

  const [accounts, lines] = await Promise.all([
    prisma.chartOfAccount.findMany({
      where: { organizationId: tenant.organizationId },
      select: { id: true, code: true, name: true, type: true },
      orderBy: [{ code: "asc" }],
    }),
    prisma.journalEntryLine.findMany({
      where: {
        organizationId: tenant.organizationId,
        journalEntry: {
          organizationId: tenant.organizationId,
          status: JournalEntryStatus.POSTED,
          currency,
          postingDate: { lte: input.to },
        },
      },
      select: { accountId: true, debit: true, credit: true, journalEntry: { select: { postingDate: true } } },
    }),
  ]);
  return calculateFinancialStatements(
    accounts,
    lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit, postingDate: line.journalEntry.postingDate })),
    input.from,
    input.to,
    currency,
  );
}
