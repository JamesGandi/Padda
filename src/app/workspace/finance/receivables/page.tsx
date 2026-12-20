import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountsReceivable, listCustomerPayments } from "@/modules/finance/accounts-receivable";
import { allocateCustomerPaymentAction, recordCustomerPaymentAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; recorded?: string; allocated?: string }> };

export default async function ReceivablesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const [invoices, payments] = await Promise.all([canRead ? listAccountsReceivable(tenant) : Promise.resolve([]), canRead ? listCustomerPayments(tenant) : Promise.resolve([])]);
  const currencySummaries = [...invoices.reduce((groups, invoice) => {
    const current = groups.get(invoice.currency) ?? {
      currency: invoice.currency, openCount: 0, outstanding: 0, overdueCount: 0,
      overdueOutstanding: 0, current: 0, days1To30: 0, days31To60: 0, days61To90: 0, over90Days: 0,
    };
    const balance = Math.max(0, Number(invoice.outstandingAmount));
    if (balance > 0) current.openCount += 1;
    current.outstanding += balance;
    if (invoice.isOverdue && balance > 0) { current.overdueCount += 1; current.overdueOutstanding += balance; }
    if (invoice.bucket === "CURRENT") current.current += balance;
    if (invoice.bucket === "1_30") current.days1To30 += balance;
    if (invoice.bucket === "31_60") current.days31To60 += balance;
    if (invoice.bucket === "61_90") current.days61To90 += balance;
    if (invoice.bucket === "90_PLUS") current.over90Days += balance;
    groups.set(invoice.currency, current);
    return groups;
  }, new Map<string, { currency: string; openCount: number; outstanding: number; overdueCount: number; overdueOutstanding: number; current: number; days1To30: number; days31To60: number; days61To90: number; over90Days: number }>()).values()];
  const messages: Record<string, string> = { forbidden: "Your role does not allow that operation.", duplicate: "That receipt number is already in use.", invalid: "The payment could not be recorded. Check the invoice, amount, customer and currency.", allocation: "The receipt could not be allocated. Check its unapplied balance, invoice and currency." };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div><Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Accounts receivable</h1><p className="mt-1 text-sm text-slate-500">Issued customer invoices, receipts and outstanding balances.</p></div>
        <div className="flex flex-wrap gap-2"><a href="/workspace/finance/receivables/export" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Export aging CSV</a><a href="/workspace/finance/receivables/receipts/export" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Export receipts CSV</a><Link href="/workspace/finance/ledger" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">General ledger</Link><Link href="/workspace/sales" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Sales and invoicing</Link></div>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {params.recorded && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Customer payment recorded and allocated. Invoice balances updated.</p>}
      {params.allocated && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Unapplied receipt funds allocated to the invoice. Receivable balances updated.</p>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view receivables.</p> : <>
        <section className="mb-8"><h2 className="mb-3 text-sm font-semibold text-slate-700">Receivables summary by currency</h2>{currencySummaries.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No outstanding balances.</p> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{currencySummaries.map((summary) => <article key={summary.currency} className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm font-semibold text-slate-700">{summary.currency}</p><div className="mt-3 grid grid-cols-2 gap-3"><div><p className="text-xs text-slate-500">Open invoices</p><p className="mt-1 text-2xl font-semibold tabular-nums">{summary.openCount}</p></div><div><p className="text-xs text-slate-500">Overdue invoices</p><p className="mt-1 text-2xl font-semibold tabular-nums">{summary.overdueCount}</p></div><div><p className="text-xs text-slate-500">Outstanding</p><p className="mt-1 text-lg font-semibold tabular-nums">{summary.outstanding.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">Overdue amount</p><p className="mt-1 text-lg font-semibold tabular-nums">{summary.overdueOutstanding.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">Current / not due</p><p className="mt-1 text-sm font-semibold tabular-nums">{summary.current.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">1–30 days overdue</p><p className="mt-1 text-sm font-semibold tabular-nums">{summary.days1To30.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">31–60 days overdue</p><p className="mt-1 text-sm font-semibold tabular-nums">{summary.days31To60.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">61–90 days overdue</p><p className="mt-1 text-sm font-semibold tabular-nums">{summary.days61To90.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div><p className="text-xs text-slate-500">Over 90 days overdue</p><p className="mt-1 text-sm font-semibold tabular-nums">{summary.over90Days.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div></div></article>)}</div>}</section>
        <section className="mb-9"><div className="mb-3"><h2 className="text-lg font-semibold">Invoice balances</h2><p className="text-sm text-slate-500">Balances are calculated from receipt allocations; draft and void invoices are excluded.</p></div>
          {invoices.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No issued customer invoices yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Invoice</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Due / aging</th><th className="px-3 py-3 text-right">Invoice total</th><th className="px-3 py-3 text-right">Paid</th><th className="px-3 py-3 text-right">Outstanding</th><th className="px-3 py-3">Status / receipt</th></tr></thead><tbody className="divide-y divide-slate-100">{invoices.map((invoice) => <tr key={invoice.id}><td className="px-3 py-3 font-semibold">{invoice.invoiceNumber}</td><td className="px-3 py-3">{invoice.customer.name}</td><td className="px-3 py-3">{invoice.dueDate ? invoice.dueDate.toLocaleDateString("en-NG") : "No due date"}<span className="mt-1 block text-xs text-slate-500">{invoice.bucket === "SETTLED" ? "Settled" : invoice.bucket === "CURRENT" ? "Current" : `${invoice.daysPastDue} days overdue · ${invoice.bucket === "90_PLUS" ? "90+ days" : invoice.bucket.replace("_", "–") + " days"}`}</span></td><td className="px-3 py-3 text-right tabular-nums">{invoice.currency} {invoice.total.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{invoice.paidAmount.toFixed(2)}</td><td className="px-3 py-3 text-right font-semibold tabular-nums">{invoice.outstandingAmount.toFixed(2)}</td><td className="min-w-64 px-3 py-3">{invoice.outstandingAmount.gt(0) && canManage ? <form action={recordCustomerPaymentAction} className="grid gap-2"><input type="hidden" name="customerId" value={invoice.customerId} /><input type="hidden" name="invoiceId" value={invoice.id} /><input name="paymentNumber" required maxLength={64} placeholder="Receipt number" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><input name="amount" required type="number" min="0.0001" max={invoice.outstandingAmount.toString()} step="0.0001" defaultValue={invoice.outstandingAmount.toString()} className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><select name="paymentMethod" required className="w-full rounded border border-slate-300 px-2 py-1 text-xs"><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="CARD">Card</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select><input name="reference" maxLength={120} placeholder="Bank / transaction reference (optional)" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><button className="rounded bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white">Record receipt</button></form> : <span className="text-xs text-slate-500">{invoice.status}</span>}</td></tr>)}</tbody></table></div>}
        </section>
        <section><div className="mb-3"><h2 className="text-lg font-semibold">Recent customer receipts</h2><p className="text-sm text-slate-500">Unallocated amounts remain visible as unapplied cash; they are not silently assigned.</p></div>{payments.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No customer receipts recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Receipt</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Method</th><th className="px-3 py-3 text-right">Received</th><th className="px-3 py-3 text-right">Allocated</th><th className="px-3 py-3 text-right">Unapplied</th></tr></thead><tbody className="divide-y divide-slate-100">{payments.map((payment) => { const allocated = payment.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0); return <tr key={payment.id}><td className="px-3 py-3 font-semibold">{payment.paymentNumber}</td><td className="px-3 py-3">{payment.customer.name}</td><td className="px-3 py-3">{payment.receivedAt.toLocaleDateString("en-NG")}</td><td className="px-3 py-3">{payment.paymentMethod}</td><td className="px-3 py-3 text-right tabular-nums">{payment.currency} {payment.amount.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{allocated.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{payment.amount.minus(allocated).toFixed(2)}</td></tr>; })}</tbody></table></div>}</section>
        <section className="mt-9">
          <div className="mb-3"><h2 className="text-lg font-semibold">Apply unapplied customer receipts</h2><p className="text-sm text-slate-500">Apply money already received to an open invoice for the same customer and currency. No new cash entry is created.</p></div>
          {payments.every((payment) => {
            const allocated = payment.allocations.reduce((sum, item) => sum + Number(item.amount), 0);
            return Number(payment.amount) - allocated <= 0 || !invoices.some((invoice) => invoice.customerId === payment.customerId && invoice.currency === payment.currency && invoice.outstandingAmount.gt(0));
          }) ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">There are no unapplied receipts with matching open invoices.</p> : <div className="grid gap-3 md:grid-cols-2">{payments.map((payment) => {
            const allocated = payment.allocations.reduce((sum, item) => sum + Number(item.amount), 0);
            const unapplied = Number(payment.amount) - allocated;
            const eligibleInvoices = invoices.filter((invoice) => invoice.customerId === payment.customerId && invoice.currency === payment.currency && invoice.outstandingAmount.gt(0));
            if (unapplied <= 0 || eligibleInvoices.length === 0) return null;
            return <article key={payment.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="font-semibold">{payment.paymentNumber} · {payment.customer.name}</p>
              <p className="mt-1 text-sm text-slate-500">{payment.currency} {unapplied.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} unapplied</p>
              {canManage ? <form action={allocateCustomerPaymentAction} className="mt-3 grid gap-2">
                <input type="hidden" name="paymentId" value={payment.id} />
                <input type="hidden" name="applicationId" value={randomUUID()} />
                <label className="text-xs font-medium text-slate-600">Open invoice</label>
                <select name="invoiceId" required className="w-full rounded border border-slate-300 px-2 py-2 text-sm">{eligibleInvoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.invoiceNumber} · due {invoice.outstandingAmount.toFixed(2)} {invoice.currency}</option>)}</select>
                <label className="text-xs font-medium text-slate-600">Amount to apply</label>
                <input name="amount" required type="number" min="0.0001" max={Math.min(unapplied, Number(eligibleInvoices[0].outstandingAmount)).toFixed(4)} step="0.0001" defaultValue={Math.min(unapplied, Number(eligibleInvoices[0].outstandingAmount)).toFixed(4)} className="w-full rounded border border-slate-300 px-2 py-2 text-sm" />
                <button className="rounded bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">Apply receipt</button>
              </form> : <p className="mt-2 text-xs text-slate-500">You do not have permission to allocate receipts.</p>}
            </article>;
          })}</div>}
        </section>
      </>}
    </main>
  );
}