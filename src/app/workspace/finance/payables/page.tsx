import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountsPayable, listSupplierBills } from "@/modules/finance/accounts-payable";
import { createSupplierBillDraftAction, issueSupplierBillAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; issued?: string }> };

export default async function PayablesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const [bills, payables, receiptLines] = await Promise.all([
    canRead ? listSupplierBills(tenant) : Promise.resolve([]),
    canRead ? listAccountsPayable(tenant) : Promise.resolve([]),
    canManage ? prisma.purchaseOrderReceiptLine.findMany({ where: { organizationId: tenant.organizationId }, include: { receipt: { include: { purchaseOrder: { include: { supplier: true } } } }, supplierBillLines: { include: { bill: { select: { status: true } } } } }, orderBy: { receipt: { receivedAt: "desc" } }, take: 300 }) : Promise.resolve([]),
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
            <div className="grid grid-cols-2 gap-2"><label className="text-xs text-slate-600">Bill date<input name="issueDate" required type="date" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label><label className="text-xs text-slate-600">Due date<input name="dueDate" type="date" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label><label className="col-span-2 text-xs text-slate-600">Input tax amount<input name="taxTotal" type="number" min="0" step="0.0001" defaultValue="0" className="mt-1 w-full rounded border border-slate-300 px-2 py-2 text-sm" /></label><button className="col-span-2 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">Create draft</button></div>
          </form>)}</div>}
        </section>}
        <section><h2 className="mb-3 text-lg font-semibold">Supplier bills</h2>{bills.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No supplier bills recorded yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Bill</th><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Date / due</th><th className="px-3 py-3 text-right">Subtotal</th><th className="px-3 py-3 text-right">Tax</th><th className="px-3 py-3 text-right">Total</th><th className="px-3 py-3">Status / action</th></tr></thead><tbody className="divide-y divide-slate-100">{bills.map((bill) => <tr key={bill.id}><td className="px-3 py-3 font-semibold">{bill.billNumber}<p className="text-xs font-normal text-slate-500">{bill.supplierReference}</p></td><td className="px-3 py-3">{bill.supplier.name}</td><td className="px-3 py-3">{bill.issueDate?.toLocaleDateString("en-NG") ?? "—"}<p className="text-xs text-slate-500">Due {bill.dueDate?.toLocaleDateString("en-NG") ?? "—"}</p></td><td className="px-3 py-3 text-right tabular-nums">{bill.subtotal.toFixed(2)}</td><td className="px-3 py-3 text-right tabular-nums">{bill.taxTotal.toFixed(2)}</td><td className="px-3 py-3 text-right font-semibold tabular-nums">{bill.currency} {bill.total.toFixed(2)}</td><td className="px-3 py-3">{bill.status === "DRAFT" && canManage ? <form action={issueSupplierBillAction}><input type="hidden" name="billId" value={bill.id} /><button className="rounded bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white">Issue bill</button></form> : <span className="text-xs text-slate-600">{bill.status}</span>}</td></tr>)}</tbody></table></div>}</section>
      </>}
    </main>
  );
}
