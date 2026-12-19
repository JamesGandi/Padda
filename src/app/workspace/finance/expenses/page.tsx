import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listExpenses, listExpensePayments, listAvailableExpenseDocuments } from "@/modules/finance/expenses";
import { createExpenseDraftAction, submitExpenseForApprovalAction, recordExpenseReimbursementAction, cancelExpenseDraftAction, attachExpenseDocumentAction, detachExpenseDocumentAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; submitted?: string; reimbursed?: string; payment?: string; cancelled?: string; attached?: string; detached?: string }> };

const money = (amount: { toString(): string }, currency: string) =>
  currency + " " + Number(amount.toString()).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function ExpensesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.expensesRead);
  const canManage = hasPermission(tenant, PERMISSIONS.expensesManage);
  const expenses = canRead ? await listExpenses(tenant) : [];
  const payments = canRead ? await listExpensePayments(tenant) : [];
  const canReadDocuments = hasPermission(tenant, PERMISSIONS.documentsRead);
  const availableDocuments = canRead && canReadDocuments ? await listAvailableExpenseDocuments(tenant) : [];
  const pendingByCurrency = expenses.filter((expense) => expense.status === "PENDING_APPROVAL").reduce<Record<string, number>>((totals, expense) => { totals[expense.currency] = (totals[expense.currency] ?? 0) + Number(expense.amount); return totals; }, {});
  const messages: Record<string, string> = {
    forbidden: "Your role does not allow that operation.",
    duplicate: "An expense with that number already exists.",
    invalid: "The expense could not be saved. Check the fields and try again.",
    submit: "The expense could not be submitted. Confirm that an active EXPENSE approval workflow is configured.",
    reimburse: "The reimbursement could not be recorded. Check the payment details and required ledger mappings.",
    cancel: "Only an existing draft expense can be cancelled.",
    attachment: "The document could not be attached. Confirm it is available in this organization and that the expense accepts attachments.",
  };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div><Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Expenses</h1><p className="mt-1 text-sm text-slate-500">Capture business expenses and route claims through approval.</p></div>
        <div className="flex gap-2"><Link href="/workspace/approvals" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Approvals</Link><Link href="/workspace/finance/ledger" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">General ledger</Link></div>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {params.created && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Expense draft created.</p>}
      {params.submitted && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Expense submitted for approval.</p>}
      {(params.reimbursed || params.payment) && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Payment recorded and posted to the general ledger. Any remaining balance stays approved for further payments.</p>}
      {params.cancelled && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Draft cancelled. The record remains available for audit history.</p>}
      {params.attached && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Receipt attached to the expense.</p>}
      {params.detached && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Receipt removed from the draft.</p>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view expenses.</p> : <>
        <section className="mb-8 grid gap-4 sm:grid-cols-3">
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Expense records</p><p className="mt-2 text-3xl font-semibold tabular-nums">{expenses.length}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Pending approval</p><p className="mt-2 text-3xl font-semibold tabular-nums">{expenses.filter((expense) => expense.status === "PENDING_APPROVAL").length}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Pending amount by currency</p>{Object.keys(pendingByCurrency).length === 0 ? <p className="mt-2 text-sm font-medium text-slate-500">No pending claims</p> : <div className="mt-2 space-y-1">{Object.entries(pendingByCurrency).sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => <p key={currency} className="text-lg font-semibold tabular-nums">{money({ toString: () => String(amount) }, currency)}</p>)}</div>}</article>
        </section>
        {canManage && <section className="mb-9 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 text-lg font-semibold">Create expense draft</h2>
          <p className="mb-4 text-sm text-slate-500">Drafts can be submitted once an active EXPENSE approval workflow has been configured.</p>
          <form action={createExpenseDraftAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-sm font-medium text-slate-700">Expense number<input name="expenseNumber" required maxLength={64} placeholder="EXP-0001" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700">Category<input name="category" required maxLength={80} placeholder="Travel, meals, utilities…" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700">Merchant<input name="merchant" maxLength={160} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700">Amount<input name="amount" required inputMode="decimal" placeholder="0.00" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700">Currency<input name="currency" required defaultValue="NGN" maxLength={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700">Expense date<input name="expenseDate" required type="date" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Description<input name="description" required maxLength={500} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            <div className="flex items-end"><button className="w-full rounded-lg bg-emerald-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">Save draft</button></div>
          </form>
        </section>}
        <section>
          <h2 className="mb-3 text-lg font-semibold">Expense register</h2>
          {expenses.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No expenses have been recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Expense</th><th className="px-4 py-3">Category / merchant</th><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Action</th></tr></thead><tbody className="divide-y divide-slate-100">{expenses.map((expense) => <tr key={expense.id}><td className="px-4 py-3"><p className="font-semibold text-slate-900">{expense.expenseNumber}</p><p className="max-w-xs truncate text-xs text-slate-500">{expense.description}</p>{expense.attachments.length > 0 && <ul className="mt-2 space-y-1">{expense.attachments.map((attachment) => <li key={attachment.id} className="text-xs text-slate-600">📎 {attachment.document.originalName}{canManage && expense.status === "DRAFT" && <form action={detachExpenseDocumentAction} className="ml-2 inline"><input type="hidden" name="expenseId" value={expense.id}/><input type="hidden" name="documentId" value={attachment.document.id}/><button className="font-semibold text-rose-700 hover:underline">Remove</button></form>}</li>)}</ul>}{canManage && canReadDocuments && ["DRAFT","PENDING_APPROVAL","APPROVED"].includes(expense.status) && <form action={attachExpenseDocumentAction} className="mt-2 flex max-w-xs gap-1"><input type="hidden" name="expenseId" value={expense.id}/><select name="documentId" required defaultValue="" aria-label="Available receipt document" className="min-w-0 flex-1 rounded border border-slate-300 px-1 py-1 text-xs"><option value="" disabled>{availableDocuments.length ? "Choose receipt" : "No available documents"}</option>{availableDocuments.filter((document) => !expense.attachments.some((attachment) => attachment.document.id === document.id)).map((document) => <option key={document.id} value={document.id}>{document.originalName}</option>)}</select><button disabled={availableDocuments.every((document) => expense.attachments.some((attachment) => attachment.document.id === document.id))} className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold disabled:opacity-40">Attach</button></form>}</td><td className="px-4 py-3">{expense.category}<p className="text-xs text-slate-500">{expense.merchant ?? "—"}</p></td><td className="px-4 py-3">{expense.expenseDate.toLocaleDateString("en-NG")}</td><td className="px-4 py-3 text-right font-medium tabular-nums">{money(expense.amount, expense.currency)}</td><td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold">{expense.status.replaceAll("_", " ")}</span></td><td className="px-4 py-3">{canManage && expense.status === "DRAFT" ? <div className="flex flex-col items-start gap-2"><form action={submitExpenseForApprovalAction}><input type="hidden" name="expenseId" value={expense.id} /><button className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-semibold text-emerald-800">Submit for approval</button></form><form action={cancelExpenseDraftAction}><input type="hidden" name="expenseId" value={expense.id} /><button className="text-xs font-semibold text-rose-700 hover:underline">Cancel draft</button></form></div> : canManage && expense.status === "APPROVED" ? <form action={recordExpenseReimbursementAction} className="flex min-w-52 flex-col gap-1.5"><input type="hidden" name="expenseId" value={expense.id} /><input name="paymentNumber" required maxLength={64} placeholder="Payment number" aria-label="Payment number" className="rounded border border-slate-300 px-2 py-1 text-xs" /><input name="paymentMethod" required maxLength={40} placeholder="Bank transfer / cash" aria-label="Payment method" className="rounded border border-slate-300 px-2 py-1 text-xs" /><input name="amount" required inputMode="decimal" placeholder="Payment amount" aria-label="Payment amount" className="rounded border border-slate-300 px-2 py-1 text-xs" /><input name="reference" maxLength={120} placeholder="Reference (optional)" aria-label="Payment reference" className="rounded border border-slate-300 px-2 py-1 text-xs" /><label className="text-xs text-slate-600">Payment date<input name="paidAt" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} aria-label="Payment date" className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" /></label><button className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-semibold text-emerald-800">Record payment</button></form> : "—"}</td></tr>)}</tbody></table></div>}
        </section>
        <section className="mt-9">
          <h2 className="mb-3 text-lg font-semibold">Reimbursement history</h2>
          {payments.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No reimbursements recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Payment</th><th className="px-4 py-3">Expense</th><th className="px-4 py-3">Paid on</th><th className="px-4 py-3">Method / reference</th><th className="px-4 py-3 text-right">Amount</th></tr></thead><tbody className="divide-y divide-slate-100">{payments.map((payment) => <tr key={payment.id}><td className="px-4 py-3 font-semibold">{payment.paymentNumber}</td><td className="px-4 py-3">{payment.expense.expenseNumber}<p className="text-xs text-slate-500">{payment.expense.description}</p></td><td className="px-4 py-3">{payment.paidAt.toLocaleDateString("en-NG")}</td><td className="px-4 py-3">{payment.paymentMethod}<p className="text-xs text-slate-500">{payment.reference ?? "—"}</p></td><td className="px-4 py-3 text-right font-medium tabular-nums">{money(payment.amount, payment.currency)}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
    </main>
  );
}
