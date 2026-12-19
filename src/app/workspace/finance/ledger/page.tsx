import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { getTrialBalance, listJournalEntries, listLedgerAccounts } from "@/modules/finance/general-ledger";
import { seedStarterChartAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; seeded?: string }> };

export default async function GeneralLedgerPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.ledgerRead);
  const canManage = hasPermission(tenant, PERMISSIONS.ledgerManage);
  const [accounts, journal, trialBalance] = canRead ? await Promise.all([listLedgerAccounts(tenant), listJournalEntries(tenant), getTrialBalance(tenant)]) : [[], [], null];
  return <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
      <div><Link href="/workspace/finance/receivables" className="text-sm font-medium text-emerald-800">← Finance / Receivables</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">General ledger</h1><p className="mt-1 text-sm text-slate-500">Chart of accounts, posted journal balances and trial balance.</p></div>
      <Link href="/workspace/finance/receivables" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Accounts receivable</Link>
    </header>
    {params.error === "forbidden" && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Your role does not allow that operation.</p>}
    {params.seeded && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Starter chart checked. Existing account codes were preserved.</p>}
    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view the general ledger.</p> : <>
      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Active accounts</p><p className="mt-2 text-3xl font-semibold tabular-nums">{accounts.length}</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Posted journal entries</p><p className="mt-2 text-3xl font-semibold tabular-nums">{journal.filter((entry) => entry.status === "POSTED").length}</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Trial balance status</p><p className="mt-2 text-2xl font-semibold">{trialBalance?.isBalanced ? "Balanced" : "No posted balance"}</p><p className="mt-1 text-xs text-slate-500">As of {trialBalance?.asOf.toLocaleDateString("en-NG")}</p></article>
      </section>
      {canManage && <form action={seedStarterChartAction} className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5"><div><h2 className="font-semibold">Starter chart of accounts</h2><p className="mt-1 text-sm text-slate-500">Adds standard SME account codes without overwriting existing accounts.</p></div><button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Set up starter chart</button></form>}
      <section className="mb-8"><h2 className="mb-3 text-lg font-semibold">Trial balance</h2><p className="mb-3 text-sm text-slate-500">Only posted journals are included. Draft journals have no effect on balances.</p>
        {!trialBalance || trialBalance.rows.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">Create accounts and post balanced journals to begin.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">Code</th><th className="px-4 py-3">Account</th><th className="px-4 py-3">Type</th><th className="px-4 py-3 text-right">Debit</th><th className="px-4 py-3 text-right">Credit</th></tr></thead><tbody className="divide-y divide-slate-100">{trialBalance.rows.map((row) => <tr key={row.accountId}><td className="px-4 py-3 font-mono">{row.code}</td><td className="px-4 py-3 font-medium">{row.name}</td><td className="px-4 py-3">{row.type}</td><td className="px-4 py-3 text-right tabular-nums">{row.debit.toFixed(2)}</td><td className="px-4 py-3 text-right tabular-nums">{row.credit.toFixed(2)}</td></tr>)}</tbody><tfoot className="bg-slate-50 font-semibold"><tr><td className="px-4 py-3" colSpan={3}>Totals</td><td className="px-4 py-3 text-right tabular-nums">{trialBalance.totals.debit.toFixed(2)}</td><td className="px-4 py-3 text-right tabular-nums">{trialBalance.totals.credit.toFixed(2)}</td></tr></tfoot></table></div>}
      </section>
      <section><h2 className="mb-3 text-lg font-semibold">Chart of accounts</h2><div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">Code</th><th className="px-4 py-3">Account</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100">{accounts.map((account) => <tr key={account.id}><td className="px-4 py-3 font-mono">{account.code}</td><td className="px-4 py-3 font-medium">{account.name}</td><td className="px-4 py-3">{account.type}</td><td className="px-4 py-3">{account.isActive ? "Active" : "Archived"}</td></tr>)}</tbody></table></div></section>
    </>}
  </main>;
}
