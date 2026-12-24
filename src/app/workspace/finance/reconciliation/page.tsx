import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { getSubledgerControlReconciliation } from "@/modules/finance/subledger-reconciliation";
import { getInventoryControlReconciliation } from "@/modules/inventory/inventory-control-reconciliation";
import { getCustomerAllocationEventHistoryStatus } from "@/modules/finance/customer-allocation-event-history";
import { initializeCustomerAllocationHistoryAction } from "./actions";

type Props = { searchParams: Promise<{ asOf?: string; currency?: string; initialized?: string; error?: string }> };

function parseDate(value: string | undefined) {
  const candidate = value ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const date = new Date(candidate + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === candidate ? date : null;
}

function amount(value: { toFixed: (places: number) => string }, currency: string) {
  return currency + " " + value.toFixed(2);
}

export default async function SubledgerReconciliationPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }

  const params = await searchParams;
  const asOf = parseDate(params.asOf);
  const requestedCurrency = params.currency?.trim().toUpperCase();
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const historyStatus = canRead ? await getCustomerAllocationEventHistoryStatus(tenant) : null;
  let report: Awaited<ReturnType<typeof getSubledgerControlReconciliation>> | null = null;
  let errorMessage: string | null = null;
  let inventoryReport: Awaited<ReturnType<typeof getInventoryControlReconciliation>> | null = null;
  let inventoryErrorMessage: string | null = null;

  if (canRead && asOf && (!requestedCurrency || /^[A-Z]{3}$/.test(requestedCurrency))) {
    try {
      report = await getSubledgerControlReconciliation(tenant, { asOf, currency: requestedCurrency || undefined });
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : "Unable to calculate the reconciliation.";
    }
    try {
      inventoryReport = await getInventoryControlReconciliation(tenant, { currency: requestedCurrency || undefined });
    } catch (error) {
      inventoryErrorMessage = error instanceof Error ? error.message : "Unable to calculate inventory reconciliation.";
    }
  } else if (!asOf || (requestedCurrency && !/^[A-Z]{3}$/.test(requestedCurrency))) {
    errorMessage = "Enter a valid date and, if supplied, a three-letter currency code.";
  }

  const currency = report?.currency ?? requestedCurrency ?? "Organization base currency";
  const panels = report ? [
    { title: "Accounts receivable", account: report.accountsReceivable.account, result: report.accountsReceivable, normal: "Debit-normal asset" },
    { title: "Accounts payable", account: report.accountsPayable.account, result: report.accountsPayable, normal: "Credit-normal liability" },
  ] : [];

  return <main className="mx-auto min-h-screen max-w-6xl px-5 py-10">
    <header className="mb-8 border-b border-slate-200 pb-6">
      <Link href="/workspace/finance/ledger" className="text-sm font-medium text-emerald-800">← Finance / General ledger</Link>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Subledger reconciliation</h1>
      <p className="mt-1 text-sm text-slate-500">Compare customer and supplier balances with their posted GL control accounts.</p>
    </header>

    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your role does not allow access to finance records.</p> : <>
      {params.initialized && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">Immutable customer allocation history initialized. Historical reconciliation is now available from the cutover date onward.</p>}
      {params.error === "allocation-history" && <p role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Allocation history could not be initialized. Confirm the text exactly, and check that existing allocation events reconcile with current allocation balances.</p>}
      {params.error === "forbidden" && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">Your role does not allow this operation.</p>}
      {historyStatus && (historyStatus.customerAllocationEventsCutoverAt ? (
        <p className="mb-5 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">Customer allocation history coverage begins <strong>{historyStatus.customerAllocationEventsCutoverAt.toISOString().slice(0, 10)}</strong>. Legacy opening events: {historyStatus.customerAllocationEventsBaselineEventCount ?? 0}, total baseline amount: {historyStatus.customerAllocationEventsBaselineAmount?.toFixed(2) ?? "0.00"}.</p>
      ) : (
        <section className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="font-semibold text-amber-950">Initialize immutable customer allocation history</h2>
          <p className="mt-2 text-sm leading-6 text-amber-900">This one-time cutover records each legacy allocation's current balance as an opening event. It does not reconstruct unknown dates before the cutover; reports earlier than the cutover date will remain unavailable. Existing event histories must match their current allocation balances or initialization will abort without changes. Verify current AR balances before proceeding.</p>
          {canManage ? <form action={initializeCustomerAllocationHistoryAction} className="mt-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-xs font-medium text-amber-950">Type INITIALIZE to confirm<input name="confirmation" required pattern="INITIALIZE" placeholder="INITIALIZE" className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"/></label>
            <button className="rounded-lg bg-amber-900 px-4 py-2 text-sm font-semibold text-white">Initialize history</button>
          </form> : <p className="mt-3 text-sm text-amber-900">A finance manager must initialize allocation history before reconciliation can run.</p>}
        </section>
      ))}
      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <label className="grid gap-1 text-xs font-medium text-slate-600">As of date<input name="asOf" type="date" required min={historyStatus?.customerAllocationEventsCutoverAt?.toISOString().slice(0, 10)} max={new Date().toISOString().slice(0, 10)} defaultValue={asOf?.toISOString().slice(0, 10)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label>
        <label className="grid gap-1 text-xs font-medium text-slate-600">Currency<input name="currency" defaultValue={report?.currency ?? requestedCurrency ?? ""} maxLength={3} placeholder="Base currency" className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"/></label>
        <button className="rounded-lg bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">Run reconciliation</button>
      </form>

      {errorMessage && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{errorMessage}</p>}

      {report && <>
        <p className="mb-5 text-xs text-slate-500">As of {report.asOf.toISOString().slice(0, 10)} · Currency: {currency}. Balances are not converted or combined across currencies.</p>
        <div className="grid gap-4 lg:grid-cols-2">
          {panels.map((panel) => <section key={panel.title} className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h2 className="font-semibold">{panel.title}</h2><p className="mt-1 text-xs text-slate-500">{panel.account.code} · {panel.account.name} · {panel.normal}</p></div>
              <span className={panel.result.isReconciled ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800" : "rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800"}>{panel.result.isReconciled ? "Reconciled" : "Variance found"}</span>
            </div>
            <dl className="mt-5 grid gap-3 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Source documents</dt><dd className="font-medium tabular-nums">{panel.result.documentCount}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Subledger balance</dt><dd className="font-medium tabular-nums">{amount(panel.result.subledgerBalance, report.currency)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">GL control balance</dt><dd className="font-medium tabular-nums">{amount(panel.result.ledgerBalance, report.currency)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-slate-200 pt-3"><dt className="font-semibold">Variance (subledger − GL)</dt><dd className="font-semibold tabular-nums">{amount(panel.result.variance, report.currency)}</dd></div>
            </dl>
          </section>)}
        </div>
        <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="font-semibold">Inventory valuation reconciliation</h2><p className="mt-1 text-xs text-slate-500">Compares current valued stock balances with posted inventory asset balances, including source-linked inventory journals. Historical inventory snapshots are not yet available.</p></div>
            {inventoryReport && <span className={inventoryReport.isReconciled ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800" : "rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800"}>{inventoryReport.isReconciled ? "Reconciled" : "Variance found"}</span>}
          </div>
          {inventoryErrorMessage && <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{inventoryErrorMessage}</p>}
          {inventoryReport && <><p className="mt-3 text-xs text-slate-500">{inventoryReport.account.code} · {inventoryReport.account.name} · {inventoryReport.valuationEntryCount} valuation entries · {inventoryReport.currency}</p>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-slate-500">Valuation subledger</dt><dd className="mt-1 font-semibold tabular-nums">{amount(inventoryReport.subledgerBalance, inventoryReport.currency)}</dd></div>
              <div><dt className="text-slate-500">GL inventory balance</dt><dd className="mt-1 font-semibold tabular-nums">{amount(inventoryReport.ledgerBalance, inventoryReport.currency)}</dd></div>
              <div><dt className="text-slate-500">Variance (subledger − GL)</dt><dd className="mt-1 font-semibold tabular-nums">{amount(inventoryReport.variance, inventoryReport.currency)}</dd></div>
            </dl>
          </>}
        </section>
        <p className="mt-6 text-xs leading-5 text-slate-500">These are read-only internal control reports. Variances are surfaced for investigation; Padda does not create adjusting journals automatically. Review timing differences, manual control-account postings, reversals and source-document history before making corrections.</p>
      </>}
    </>}
  </main>;
}
