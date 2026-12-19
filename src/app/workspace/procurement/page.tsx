import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listSuppliers } from "@/modules/parties/business-contacts";
import { listPurchaseOrders } from "@/modules/procurement/purchase-orders";
import { listWarehouses } from "@/modules/inventory/warehouses";
import { createPurchaseOrderAction, decidePurchaseOrderAction, receivePurchaseOrderAction, submitPurchaseOrderForApprovalAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; received?: string; submitted?: string }> };

export default async function ProcurementPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.procurementRead);
  const canManage = hasPermission(tenant, PERMISSIONS.procurementManage);
  const canReceive = canManage && hasPermission(tenant, PERMISSIONS.stockReceive) && hasPermission(tenant, PERMISSIONS.warehousesRead);
  const [suppliers, orders, warehouses] = await Promise.all([
    canManage ? listSuppliers(tenant) : Promise.resolve([]),
    canRead ? listPurchaseOrders(tenant) : Promise.resolve([]),
    canReceive ? listWarehouses(tenant) : Promise.resolve([]),
  ]);
  const messages: Record<string, string> = { duplicate: "That order number is already in use.", forbidden: "Your role does not allow that operation.", invalid: "Check the supplier and order details, then try again.", transition: "That order is no longer a draft or is unavailable.", receipt: "Goods could not be received. Check the order status, warehouse, receipt number and outstanding quantity.", "no-workflow": "Configure an active purchase order approval workflow before submitting this order." };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Purchase orders</h1>
        <p className="mt-1 text-sm text-slate-500">Draft supplier orders. Approval and goods receipt are separate controlled steps; creating a draft does not change stock or accounts.</p>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {(params.created || params.updated || params.received || params.submitted) && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{params.created ? "Draft purchase order created." : params.received ? "Goods receipt posted to inventory and valuation." : params.submitted ? "Purchase order submitted for approval." : "Purchase order updated."}</p>}
      {canManage && <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">Create a draft purchase order</h2>
        {suppliers.length === 0 ? <p className="mt-2 text-sm text-slate-500">Add an active supplier in <Link className="font-semibold text-emerald-800" href="/workspace/parties">Customers & suppliers</Link> first.</p> : <form action={createPurchaseOrderAction} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-semibold text-slate-600">Supplier<select name="supplierId" required className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.code} · {supplier.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Order number<input name="orderNumber" required maxLength={64} placeholder="PO-001" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Line description<input name="description" required maxLength={240} placeholder="Product or service" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Quantity<input name="quantity" required inputMode="decimal" placeholder="1" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Unit cost<input name="unitCost" required inputMode="decimal" placeholder="0.00" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <button className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Create draft</button>
        </form>}
      </section>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">You do not have permission to view purchase orders.</p> : orders.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No purchase orders yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">Order</th><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Total</th></tr></thead><tbody className="divide-y divide-slate-100">{orders.map((order) => <tr key={order.id}><td className="px-4 py-3 font-semibold">{order.orderNumber}</td><td className="px-4 py-3">{order.supplier.name}</td><td className="px-4 py-3 text-slate-500">{order.createdAt.toLocaleDateString("en-NG")}</td><td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium">{order.status}</span></td><td className="px-4 py-3 text-right tabular-nums">{order.currency} {order.total.toFixed(2)}{canReceive && (order.status === "APPROVED" || order.status === "PARTIALLY_RECEIVED") && <div className="mt-3 min-w-64 space-y-2 text-left">{order.lines.filter((line) => line.productId).map((line) => <form key={line.id} action={receivePurchaseOrderAction} className="rounded-lg border border-slate-200 p-2"><input type="hidden" name="purchaseOrderId" value={order.id} /><input type="hidden" name="purchaseOrderLineId" value={line.id} /><p className="text-xs font-semibold">{line.description} · ordered {line.quantity.toString()}</p><input name="receiptNumber" required maxLength={80} placeholder="GRN-001" className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" /><select name="warehouseId" required className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs">{warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} · {warehouse.name}</option>)}</select><input name="quantity" required inputMode="decimal" placeholder="Quantity received" className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" /><button className="mt-2 rounded-md bg-emerald-800 px-2 py-1 text-xs font-semibold text-white">Receive goods</button></form>)}</div>}{canManage && order.status === "DRAFT" && <div className="mt-2 flex justify-end gap-2"><form action={submitPurchaseOrderForApprovalAction}><input type="hidden" name="purchaseOrderId" value={order.id} /><button className="rounded-md bg-emerald-800 px-2 py-1 text-xs font-semibold text-white">Submit for approval</button></form><form action={decidePurchaseOrderAction}><input type="hidden" name="purchaseOrderId" value={order.id} /><input type="hidden" name="decision" value="cancel" /><button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold">Cancel</button></form></div>}</td></tr>)}</tbody></table></div>}
      <p className="mt-6 text-xs text-slate-400">Purchase orders are organization-scoped and audited. Goods receipts post valued inventory movements after approval, with partial receiving and over-receipt controls.</p>
    </main>
  );
}