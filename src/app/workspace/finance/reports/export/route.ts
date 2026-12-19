import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { getFinancialStatements } from "@/modules/finance/financial-statements";

function parseDate(value: string | null, end = false) {
  if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return null;
  const date = new Date(value + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function csvCell(value: string) {
  const safe = /^[=+@\\-\\t\\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export async function GET(request: Request) {
  if (!(await getCurrentSession())) return new Response("Unauthorized", { status: 401 });
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) {
    if (error instanceof UnauthorizedTenantContextError) return new Response("Organization context required", { status: 403 });
    throw error;
  }
  if (!hasPermission(tenant, PERMISSIONS.reportsRead)) return new Response("Forbidden", { status: 403 });

  const params = new URL(request.url).searchParams;
  const from = parseDate(params.get("from"));
  const to = parseDate(params.get("to"), true);
  const currency = (params.get("currency") || "NGN").trim().toUpperCase();
  if (!from || !to || from > to || !/^[A-Z]{3}$/.test(currency)) return new Response("Invalid report parameters", { status: 400 });

  const report = await getFinancialStatements(tenant, { from, to, currency });
  const rows: string[][] = [["Statement", "Account code", "Account name", "Amount", "Currency"]];
  const append = (section: string, accounts: typeof report.income) => {
    for (const account of accounts) rows.push([section, account.code, account.name, account.amount.toFixed(2), currency]);
  };
  append("Income statement - revenue", report.income);
  append("Income statement - expenses", report.expenses);
  append("Balance sheet - assets", report.assets);
  append("Balance sheet - liabilities", report.liabilities);
  append("Balance sheet - equity", report.equity);
  rows.push(["Summary - period profit/(loss)", "", "", report.periodProfit.toFixed(2), currency]);
  rows.push(["Summary - unclosed cumulative earnings", "", "", report.unclosedEarnings.toFixed(2), currency]);
  rows.push(["Summary - balance sheet difference", "", "", report.balanceSheetDifference.toFixed(2), currency]);

  const csv = [
    ["Padda financial reports", "", "", "", ""],
    ["Period from", from.toISOString().slice(0, 10), "Period to", to.toISOString().slice(0, 10), ""],
    ...rows,
  ].map((row) => row.map(csvCell).join(",")).join("\r\n");
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="padda-financial-reports.csv"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
