import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountsReceivable, listCustomerPayments } from "@/modules/finance/accounts-receivable";
import { recordCustomerPaymentAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; recorded?: string }> };

export default async function ReceivablesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const [invoices, payments] = await Promise.all([canRead ? listAccountsReceivable(tenant) : Promise.resolve([]), canRead ? listCustomerPayments(tenant) : Promise.resolve([])]);
  const outstanding = invoices.reduce((sum, invoice) => sum + Number(invoice.outstandingAmount), 0);
  const overdue = invoices.filter((invoice) => invoice.isOverdue);
  const overdueTotal = overdue.reduce((sum, invoice) => sum + Number(invoice.outstandingAmount), 0);
  const messages: Record<string, string> = { forbidden: "Your role does not allow that operation.", duplicate: "That receipt number is already in use.", invalid: "The payment could not be recorded. Check the invoice, amount, customer and currency." };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div><Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Accounts receivable</h1><p className="mt-1 text-sm text-slate-500">Issued customer invoices, receipts and outstanding balances.</p></div>
        <Link href="/workspace/sales" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Sales and invoicing</Link>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {params.recorded && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Customer payment recorded and allocated. Invoice balances updated.</p>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view receivables.</p> : <>
        <section className="mb-8 grid gap-4 sm:grid-cols-3">
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Open invoice count</p><p className="mt-2 text-3xl font-semibold tabular-nums">{invoices.filter((invoice) => Number(invoice.outstandingAmount) > 0).length}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Total outstanding</p><p className="mt-2 text-3xl font-semibold tabular-nums">{invoices[0]?.currency ?? "NGN"} {outstanding.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Overdue outstanding</p><p className="mt-2 text-3xl font-semibold tabular-nums">{invoices[0]?.currency ?? "NGN"} {overdueTotal.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p><p className="mt-1 text-xs text-slate-500">{overdue.length} overdue invoices</p></article>
        </section>
        <section className="mb-9"><div className="mb-3"><h2 className="text-lg font-semibold">Invoice balances</h2><p className="text-sm text-slate-500">Balances are calculated from receipt allocations; draft and void invoices are excluded.</p></div>
          {invoices.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No issued customer invoices yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Invoice</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Due</th><th className="px-3 py-3 text-right">Invoice total</th><th className="px-3 py-3 text-right">Paid</th><th className="px-3 py-3 text-right">Outstanding</th><th className="px-3 py-3">Status / receipt</th></tr></thead><tbody className="divide-y divide-slate-100">{invoices.map((invoice) => <tr key={invoice.id}><td className="px-3 py-3 font-semibold">{invoice.invoiceNumber}</td><td className="px-3 py-3">{invoice.customer.name}</td><td className="px-3 py-3">{invoice.dueDate ? invoice.dueDate.toLocaleDateString("en-NG") : "—"}{invoice.isOverdue && <span className="ml-2 text-xs font-semibold text-rose-700">Overdue</span>}</td><td className="px-3 py-3 text-right tabular-nums">{invoice.currency} {invoice.total.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{invoice.paidAmount.toFixed(2)}</td><td className="px-3 py-3 text-right font-semibold tabular-nums">{invoice.outstandingAmount.toFixed(2)}</td><td className="min-w-64 px-3 py-3">{invoice.outstandingAmount.gt(0) && canManage ? <form action={recordCustomerPaymentAction} className="grid gap-2"><input type="hidden" name="customerId" value={invoice.customerId} /><input type="hidden" name="invoiceId" value={invoice.id} /><input name="paymentNumber" required maxLength={64} placeholder="Receipt number" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><input name="amount" required type="number" min="0.0001" max={invoice.outstandingAmount.toString()} step="0.0001" defaultValue={invoice.outstandingAmount.toString()} className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><select name="paymentMethod" required className="w-full rounded border border-slate-300 px-2 py-1 text-xs"><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="CARD">Card</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select><input name="reference" maxLength={120} placeholder="Bank / transaction reference (optional)" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" /><button className="rounded bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white">Record receipt</button></form> : <span className="text-xs text-slate-500">{invoice.status}</span>}</td></tr>)}</tbody></table></div>}
        </section>
        <section><div className="mb-3"><h2 className="text-lg font-semibold">Recent customer receipts</h2><p className="text-sm text-slate-500">Unallocated amounts remain visible as unapplied cash; they are not silently assigned.</p></div>{payments.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No customer receipts recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Receipt</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Method</th><th className="px-3 py-3 text-right">Received</th><th className="px-3 py-3 text-right">Allocated</th><th className="px-3 py-3 text-right">Unapplied</th></tr></thead><tbody className="divide-y divide-slate-100">{payments.map((payment) => { const allocated = payment.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0); return <tr key={payment.id}><td className="px-3 py-3 font-semibold">{payment.paymentNumber}</td><td className="px-3 py-3">{payment.customer.name}</td><td className="px-3 py-3">{payment.receivedAt.toLocaleDateString("en-NG")}</td><td className="px-3 py-3">{payment.paymentMethod}</td><td className="px-3 py-3 text-right tabular-nums">{payment.currency} {payment.amount.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{allocated.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{payment.amount.minus(allocated).toFixed(2)}</td></tr>; })}</tbody></table></div>}</section>
      </>}
    </main>
  );
}