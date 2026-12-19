import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { getFinancialStatements } from "@/modules/finance/financial-statements";

type Props = { searchParams: Promise<{ from?: string; to?: string; currency?: string }> };

function dateValue(value: string | undefined, fallback: string, end = false) {
  const candidate = value ?? fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const date = new Date(candidate + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== candidate) return null;
  return date;
}
function money(value: { toFixed: (places: number) => string }, currency: string) {
  return currency + " " + value.toFixed(2);
}

export default async function FinancialReportsPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = dateValue(params.from, today.slice(0, 4) + "-01-01");
  const to = dateValue(params.to, today, true);
  const currency = (params.currency || "NGN").toUpperCase();
  if (!hasPermission(tenant, PERMISSIONS.reportsRead)) {
    return <main className="mx-auto max-w-5xl px-5 py-10"><h1 className="text-2xl font-bold">Financial reports</h1><p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role does not allow access to financial reports.</p></main>;
  }
  if (!from || !to || from > to || !/^[A-Z]{3}$/.test(currency)) {
    return <main className="mx-auto max-w-5xl px-5 py-10"><Link href="/workspace/finance/ledger" className="text-sm text-emerald-800">← General ledger</Link><h1 className="mt-3 text-2xl font-bold">Financial reports</h1><p role="alert" className="mt-4 text-sm text-rose-700">Enter valid dates and a three-letter currency code.</p></main>;
  }
  const report = await getFinancialStatements(tenant, { from, to, currency });
  const section = (title: string, rows: typeof report.income, total: string) => <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">{title}</h2>{rows.length === 0 ? <p className="mt-3 text-sm text-slate-500">No posted activity in this period.</p> : <div className="mt-3 divide-y divide-slate-100">{rows.map((row) => <div key={row.accountId} className="flex justify-between gap-4 py-2 text-sm"><span>{row.code} · {row.name}</span><span className="tabular-nums">{money(row.amount, currency)}</span></div>)}</div>}<div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-sm font-semibold"><span>Total</span><span className="tabular-nums">{total}</span></div></section>;
  return <main className="mx-auto min-h-screen max-w-6xl px-5 py-10">
    <header className="mb-8 border-b border-slate-200 pb-6"><Link href="/workspace/finance/ledger" className="text-sm font-medium text-emerald-800">← Finance / General ledger</Link><h1 className="mt-2 text-2xl font-bold">Financial reports</h1><p className="mt-1 text-sm text-slate-500">Statements calculated from posted journal entries only.</p></header>
    <form className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <label className="grid gap-1 text-xs font-medium text-slate-600">From<input name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label>
      <label className="grid gap-1 text-xs font-medium text-slate-600">To<input name="to" type="date" defaultValue={to.toISOString().slice(0, 10)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label>
      <label className="grid gap-1 text-xs font-medium text-slate-600">Currency<input name="currency" defaultValue={currency} maxLength={3} className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label>
      <button className="rounded-lg bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">Run reports</button>
    </form>
    <div className="mb-5"><a href={"/workspace/finance/reports/export?from=" + from.toISOString().slice(0, 10) + "&to=" + to.toISOString().slice(0, 10) + "&currency=" + currency} className="inline-flex rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Export CSV</a></div>
    <p className="mb-5 text-xs text-slate-500">Income statement: {from.toISOString().slice(0, 10)} to {to.toISOString().slice(0, 10)}. Balance sheet: cumulative posted balances through {to.toISOString().slice(0, 10)}.</p>
    <div className="grid gap-4 lg:grid-cols-2">
      {section("Income statement · Revenue", report.income, money(report.totalRevenue, currency))}
      {section("Income statement · Expenses", report.expenses, money(report.totalExpenses, currency))}
    </div>
    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Net profit / (loss) for selected period</h2><p className="mt-2 text-2xl font-bold tabular-nums">{money(report.periodProfit, currency)}</p></section>
    <h2 className="mb-3 mt-8 text-xl font-semibold">Balance sheet</h2>
    <div className="grid gap-4 lg:grid-cols-2">
      {section("Assets", report.assets, money(report.totalAssets, currency))}
      <div className="grid gap-4">{section("Liabilities", report.liabilities, money(report.totalLiabilities, currency))}{section("Equity accounts", report.equity, money(report.totalEquity, currency))}<section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Unclosed earnings (cumulative)</h2><p className="mt-2 text-lg font-semibold tabular-nums">{money(report.unclosedEarnings, currency)}</p><p className="mt-2 text-xs text-slate-500">Included in equity because formal accounting-period closing and retained-earnings transfer are not yet implemented.</p></section></div>
    </div>
    <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-5"><div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">Balance sheet check</h2><span className={report.balanceSheetDifference.isZero() ? "text-sm font-semibold text-emerald-800" : "text-sm font-semibold text-rose-800"}>{report.balanceSheetDifference.isZero() ? "Balanced" : "Out of balance"}</span></div><p className="mt-2 text-sm text-slate-600">Assets less liabilities, equity and unclosed earnings: {money(report.balanceSheetDifference, currency)}</p></section>
    <p className="mt-6 text-xs text-slate-500">These management reports are based on posted ledger entries. They are not yet statutory financial statements; tax treatment, fiscal periods, closing entries and consolidation controls remain under development.</p>
  </main>;
}
