import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountsPayable, listSupplierBills } from "@/modules/finance/accounts-payable";
import { listTaxCodes } from "@/modules/finance/tax-management";
import { createSupplierBillDraftAction, issueSupplierBillAction, recordSupplierPaymentAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; issued?: string }> };

export default async function PayablesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const [organization, bills, payables, receiptLines, suppliers, payments, taxCodes] = await Promise.all([
    prisma.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
    canRead ? listSupplierBills(tenant) : Promise.resolve([]),
    canRead ? listAccountsPayable(tenant) : Promise.resolve([]),
    canManage ? prisma.purchaseOrderReceiptLine.findMany({ where: { organizationId: tenant.organizationId }, include: { receipt: { include: { purchaseOrder: { include: { supplier: true } } } }, supplierBillLines: { include: { bill: { select: { status: true } } } } }, orderBy: { receipt: { receivedAt: "desc" } }, take: 300 }) : Promise.resolve([]),
    canManage ? prisma.supplier.findMany({ where: { organizationId: tenant.organizationId, isActive: true }, orderBy: { name: "asc" }, take: 300 }) : Promise.resolve([]),
    canRead ? (await import("@/modules/finance/accounts-payable")).listSupplierPayments(tenant) : Promise.resolve([]),
    canRead ? listTaxCodes(tenant) : Promise.resolve([]),
  ]);
  const availableLines = receiptLines.map((line) => {
    const billed = line.supplierBillLines.filter((item) => item.bill.status !== "VOID").reduce((sum, item) => sum + Number(item.quantity), 0);
    return { ...line, remaining: Number(line.quantity) - billed };
  }).filter((line) => line.remaining > 0.0000001);
  const totalOutstanding = payables.reduce((sum, bill) => sum + Number(bill.outstandingAmount), 0);
  const overdue = payables.filter((bill) => bill.isOverdue);
  const messages: Record<string, string> = { forbidden: "Your role does not allow that operation.", duplicate: "That bill number or supplier reference is already in use.", invalid: "The bill could not be saved or issued. Check the receipt quantity, supplier, currency and ledger mappings." };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div><Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Accounts payable</h1><p className="mt-1 text-sm text-slate-500">Supplier bills matched to received goods, GRNI clearing and outstanding liabilities.</p></div>
        <div className="flex flex-wrap gap-2"><Link href="/workspace/finance/ledger" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">General ledger</Link><Link href="/workspace/procurement" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Procurement</Link></div>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {params.created && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Supplier bill draft created. Review it and issue it to post the liability.</p>}
      {params.issued && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Supplier bill issued. GRNI and accounts payable have been posted to the ledger.</p>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view payables.</p> : <>
        <section className="mb-8 grid gap-4 sm:grid-cols-3">
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Issued bills</p><p className="mt-2 text-3xl font-semibold tabular-nums">{payables.length}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Outstanding payable</p><p className="mt-2 text-3xl font-semibold tabular-nums">{payables[0]?.currency ?? "NGN"} {totalOutstanding.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Overdue bills</p><p className="mt-2 text-3xl font-semibold tabular-nums">{overdue.length}</p></article>
        </section>
        {canManage && <section className="mb-9"><h2 className="mb-2 text-lg font-semibold">Create supplier bill draft</h2><p className="mb-3 text-sm text-slate-500">Choose a received purchase-order line. The bill uses its received unit cost, preventing the GRNI clearing amount from drifting from inventory receipt valuation. Enter input tax separately.</p>
          {availableLines.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No unbilled received goods are available. Record a purchase-order goods receipt first.</p> : <div className="grid gap-3">{availableLines.map((line) => <form action={createSupplierBillDraftAction} key={line.id} className="grid gap-2 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-6">
            <input type="hidden" name="supplierId" value={line.receipt.purchaseOrder.supplierId} /><input type="hidden" name="receiptLineId" value={line.id} /><input type="hidden" name="currency" value={line.receipt.purchaseOrder.currency} />
            <div className="md:col-span-2"><p className="text-sm font-semibold">{line.receipt.purchaseOrder.supplier.name}</p><p className="text-xs text-slate-500">PO {line.receipt.purchaseOrder.orderNumber} · received {line.receipt.receiptNumber}</p><p className="text-xs text-slate-500">Available: {line.remaining.toFixed(4)} units · {line.receipt.purchaseOrder.currency} {line.unitCost.toFixed(4)}</p></div>
            <label className="text-xs text-slate-600">Internal bill no.<input name="billNumber" required maxLength={64} className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Supplier invoice ref<input name="supplierReference" required maxLength={100} className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Quantity<input name="quantity" required type="number" min="0.0001" max={line.remaining} step="0.0001" defaultValue={line.remaining.toString()} className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <div className="grid grid-cols-2 gap-2"><label className="text-xs text-slate-600">Bill date<input name="issueDate" required type="date" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label><label className="text-xs text-slate-600">Due date<input name="dueDate" type="date" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label><label className="col-span-2 text-xs text-slate-600">Input tax code<select name="taxCodeId" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm"><option value="">No configured tax</option>{taxCodes.filter((code) => code.isActive).map((code) => <option key={code.id} value={code.id}>{code.code} · {code.name} · {code.isRecoverable ? "recoverable" : "non-recoverable"}</option>)}</select></label><button className="col-span-2 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">Create draft</button></div>
          </form>)}</div>}
        </section>}
        {canManage && <section className="mb-9"><h2 className="mb-2 text-lg font-semibold">Record supplier payment</h2><p className="mb-3 text-sm text-slate-500">Allocate to one issued bill or leave unallocated as a supplier advance. Payments post to the ledger immediately.</p>
          <form action={recordSupplierPaymentAction} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs text-slate-600">Supplier<select required name="supplierId" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm"><option value="">Select supplier</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
            <label className="text-xs text-slate-600">Payment number<input name="paymentNumber" required maxLength={64} className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Amount<input name="amount" required type="number" min="0.0001" step="0.0001" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Currency<input name="currency" required defaultValue={organization?.currency ?? "NGN"} maxLength={3} className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Method<select name="paymentMethod" required className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm"><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="CARD">Card</option><option value="OTHER">Other</option></select></label>
            <label className="text-xs text-slate-600">Payment date<input name="paidAt" required type="date" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Reference<input name="reference" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Apply to bill (optional)<select name="billId" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm"><option value="">Keep as supplier advance</option>{payables.map((bill) => <option key={bill.id} value={bill.id}>{bill.supplier.name} · {bill.billNumber} · {bill.currency} {bill.outstandingAmount.toFixed(2)}</option>)}</select></label>
            <label className="text-xs text-slate-600">Allocation amount<input name="allocationAmount" type="number" min="0.0001" step="0.0001" placeholder="Required if bill selected" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs text-slate-600">Withholding tax code<select name="withholdingTaxCodeId" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm"><option value="">No withholding</option>{taxCodes.filter((code) => code.isActive && code.taxType === "WITHHOLDING").map((code) => <option key={code.id} value={code.id}>{code.code} · {code.name}</option>)}</select><span className="mt-1 block text-[11px] text-slate-500">When selected, enter the net cash payment; allocation remains the gross bill settlement.</span></label>
            <div className="flex items-end"><button className="w-full rounded-lg bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">Record payment</button></div>
          </form></section>}
        <section className="mb-9"><h2 className="mb-3 text-lg font-semibold">Recent supplier payments</h2>{payments.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No supplier payments recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Payment</th><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Date</th><th className="px-3 py-3 text-right">Amount</th><th className="px-3 py-3 text-right">Allocated</th><th className="px-3 py-3 text-right">Withheld</th></tr></thead><tbody className="divide-y divide-slate-100">{payments.map((payment) => <tr key={payment.id}><td className="px-3 py-3 font-semibold">{payment.paymentNumber}</td><td className="px-3 py-3">{payment.supplier.name}</td><td className="px-3 py-3">{payment.paidAt.toLocaleDateString("en-NG")}</td><td className="px-3 py-3 text-right">{payment.currency} {payment.amount.toFixed(2)}</td><td className="px-3 py-3 text-right">{payment.currency} {payment.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0).toFixed(2)}</td><td className="px-3 py-3 text-right">{payment.withholdingAmount.gt(0) ? payment.currency + " " + payment.withholdingAmount.toFixed(2) : "—"}</td></tr>)}</tbody></table></div>}</section>
        <section><h2 className="mb-3 text-lg font-semibold">Supplier bills</h2>{bills.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No supplier bills recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Bill</th><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Date / due</th><th className="px-3 py-3 text-right">Subtotal</th><th className="px-3 py-3 text-right">Tax</th><th className="px-3 py-3 text-right">Total</th><th className="px-3 py-3">Status / action</th></tr></thead><tbody className="divide-y divide-slate-100">{bills.map((bill) => <tr key={bill.id}><td className="px-3 py-3 font-semibold">{bill.billNumber}<p className="text-xs font-normal text-slate-500">{bill.supplierReference}</p></td><td className="px-3 py-3">{bill.supplier.name}</td><td className="px-3 py-3">{bill.issueDate?.toLocaleDateString("en-NG") ?? "—"}<p className="text-xs text-slate-500">Due {bill.dueDate?.toLocaleDateString("en-NG") ?? "—"}</p></td><td className="px-3 py-3 text-right tabular-nums">{bill.subtotal.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{bill.taxTotal.toFixed(2)}</td><td className="px-3 py-3 text-right font-semibold tabular-nums">{bill.currency} {bill.total.toFixed(2)}</td><td className="px-3 py-3">{bill.status === "DRAFT" && canManage ? <form action={issueSupplierBillAction}><input type="hidden" name="billId" value={bill.id} /><button className="rounded bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white">Issue bill</button></form> : <span className="text-xs text-slate-600">{bill.status}</span>}</td></tr>)}</tbody></table></div>}</section>
      </>}
    </main>
  );
}
