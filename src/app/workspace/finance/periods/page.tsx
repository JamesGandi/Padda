import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountingPeriods } from "@/modules/finance/accounting-periods";
import { createAccountingPeriodAction, closeAccountingPeriodAction, reopenAccountingPeriodAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; closed?: string; reopened?: string }> };

export default async function AccountingPeriodsPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.ledgerRead);
  const canManage = hasPermission(tenant, PERMISSIONS.ledgerManage);
  const periods = canRead ? await listAccountingPeriods(tenant) : [];
  return <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
    <header className="mb-8 border-b border-slate-200 pb-6"><Link href="/workspace/finance/ledger" className="text-sm font-medium text-emerald-800">← General ledger</Link><h1 className="mt-2 text-2xl font-bold">Accounting periods</h1><p className="mt-1 text-sm text-slate-500">Define posting windows and control when ledger periods can be closed or reopened.</p></header>
    {params.created && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Accounting period created.</p>}
    {params.closed && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Accounting period closed. New journal postings in its date range are blocked.</p>}
    {params.reopened && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Accounting period reopened.</p>}
    {params.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{params.error === "forbidden" ? "Your role does not allow this operation." : params.error === "close" ? "The period could not be closed. Resolve draft journals and retry." : params.error === "reopen" ? "The period could not be reopened. Refresh and retry." : "Check the period name and dates. Periods cannot overlap."}</p>}
    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view accounting periods.</p> : <>
      {canManage && <form action={createAccountingPeriodAction} className="mb-8 grid gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3"><div className="sm:col-span-3"><h2 className="font-semibold">Create accounting period</h2><p className="mt-1 text-sm text-slate-500">Periods cannot overlap. Use complete date ranges, such as a calendar month or fiscal year.</p></div><label className="grid gap-1 text-sm">Period name<input name="name" required minLength={2} maxLength={80} placeholder="January 2027" className="rounded-lg border border-slate-300 px-3 py-2"/></label><label className="grid gap-1 text-sm">Start date<input name="startDate" required type="date" className="rounded-lg border border-slate-300 px-3 py-2"/></label><label className="grid gap-1 text-sm">End date<input name="endDate" required type="date" className="rounded-lg border border-slate-300 px-3 py-2"/></label><div className="sm:col-span-3"><button className="rounded-lg bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">Create period</button></div></form>}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="border-b border-slate-200 px-5 py-4"><h2 className="font-semibold">Period register</h2><p className="mt-1 text-sm text-slate-500">{periods.length} configured period{periods.length === 1 ? "" : "s"}</p></div>{periods.length === 0 ? <p className="p-6 text-sm text-slate-500">No accounting periods configured. Until the first period is created, existing journal posting behaviour remains unchanged.</p> : <div className="divide-y divide-slate-100">{periods.map((period) => <article key={period.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{period.name}</h3><span className={period.status === "OPEN" ? "rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800" : "rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700"}>{period.status}</span></div><p className="mt-1 text-sm text-slate-500">{period.startDate.toISOString().slice(0,10)} – {period.endDate.toISOString().slice(0,10)}</p>{period.closedAt && <p className="mt-1 text-xs text-slate-400">Closed {period.closedAt.toLocaleString("en-NG")}</p>}</div>{canManage && <form action={period.status === "OPEN" ? closeAccountingPeriodAction : reopenAccountingPeriodAction}><input type="hidden" name="periodId" value={period.id}/><button className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">{period.status === "OPEN" ? "Close period" : "Reopen period"}</button></form>}</article>)}</div>}</section>
    </>}
    <p className="mt-6 text-xs text-slate-500">Closing is blocked while draft journals remain in the period. Reopening and closing are audited. These controls govern posting dates; they do not yet perform year-end closing entries, tax finalization or retained-earnings transfers.</p>
  </main>;
}
