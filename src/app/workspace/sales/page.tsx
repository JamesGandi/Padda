import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listCustomers } from "@/modules/parties/business-contacts";
import { listProducts } from "@/modules/inventory/products";
import { listSalesOrders } from "@/modules/sales/sales-orders";
import { listWarehouses } from "@/modules/inventory/warehouses";
import { createSalesOrderAction, confirmSalesOrderAction, cancelSalesOrderAction, dispatchSalesOrderAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; confirmed?: string; cancelled?: string; dispatched?: string }> };

export default async function SalesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.salesRead);
  const canManage = hasPermission(tenant, PERMISSIONS.salesManage);
  const canConfirm = canManage && hasPermission(tenant, PERMISSIONS.stockRead) && hasPermission(tenant, PERMISSIONS.warehousesRead);
  const [customers, orders, warehouses, products] = await Promise.all([
    canManage ? listCustomers(tenant) : Promise.resolve([]),
    canRead ? listSalesOrders(tenant) : Promise.resolve([]),
    canConfirm ? listWarehouses(tenant) : Promise.resolve([]),
    canManage && hasPermission(tenant, PERMISSIONS.productsRead) ? listProducts(tenant, { take: 100 }) : Promise.resolve([]),
  ]);
  const messages: Record<string, string> = { duplicate: "That order number is already in use.", forbidden: "Your role does not allow that operation.", invalid: "Check the customer and order details, then try again.", reservation: "The order could not be confirmed. Check warehouse availability and available stock.", transition: "That order cannot be cancelled in its current state.", dispatch: "The dispatch could not be posted. Check the remaining reservation and dispatch quantities." };
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Sales orders</h1>
        <p className="mt-1 text-sm text-slate-500">Draft customer orders. Creating a draft does not reserve stock or post revenue.</p>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {(params.created || params.confirmed || params.cancelled || params.dispatched) && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{params.created ? "Draft sales order created." : params.confirmed ? "Order confirmed and stock reserved. Physical stock has not been dispatched." : params.dispatched ? "Dispatch posted. Inventory valuation and reservation balances updated." : "Order cancelled and active reservations released."}</p>}
      {canManage && <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">Create a draft order</h2>
        {customers.length === 0 ? <p className="mt-2 text-sm text-slate-500">Add an active customer in <Link className="font-semibold text-emerald-800" href="/workspace/parties">Customers & suppliers</Link> first.</p> : <form action={createSalesOrderAction} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-semibold text-slate-600">Customer<select name="customerId" required className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.code} · {customer.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Order number<input name="orderNumber" required maxLength={64} placeholder="SO-001" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Inventory product (optional)<select name="productId" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal"><option value="">Service / non-stock line</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</select></label><label className="text-xs font-semibold text-slate-600">Line description<input name="description" maxLength={240} placeholder="Product or service (optional if product selected)" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Quantity<input name="quantity" required inputMode="decimal" placeholder="1" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <label className="text-xs font-semibold text-slate-600">Unit price<input name="unitPrice" required inputMode="decimal" placeholder="0.00" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
          <button className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Create draft</button>
        </form>}
      </section>}
      {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">You do not have permission to view sales orders.</p> : orders.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No sales orders yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">Order</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Total</th></tr></thead><tbody className="divide-y divide-slate-100">{orders.map((order) => <tr key={order.id}><td className="px-4 py-3 font-semibold">{order.orderNumber}</td><td className="px-4 py-3">{order.customer.name}</td><td className="px-4 py-3 text-slate-500">{order.createdAt.toLocaleDateString("en-NG")}</td><td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium">{order.status}</span></td><td className="px-4 py-3 text-right tabular-nums">{order.currency} {order.total.toFixed(2)}{canConfirm && order.status === "DRAFT" && order.lines.some((line) => line.productId) && <form action={confirmSalesOrderAction} className="mt-2 flex min-w-56 flex-col gap-2"><input type="hidden" name="salesOrderId" value={order.id} /><select name="warehouseId" required className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">{warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} · {warehouse.name}</option>)}</select><button className="rounded-md bg-emerald-800 px-2 py-1 text-xs font-semibold text-white">Confirm & reserve stock</button></form>}{canManage && (order.status === "DRAFT" || order.status === "CONFIRMED") && <form action={cancelSalesOrderAction} className="mt-2"><input type="hidden" name="salesOrderId" value={order.id} /><button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold">Cancel order</button></form>}{canManage && order.status === "CONFIRMED" && order.lines.some((line) => line.reservation?.status === "ACTIVE" && line.reservation.quantity.gt(line.reservation.fulfilledQuantity)) && <form action={dispatchSalesOrderAction} className="mt-3 flex min-w-56 flex-col gap-2 rounded-lg border border-slate-200 p-2 text-left"><input type="hidden" name="salesOrderId" value={order.id} /><label className="text-xs font-semibold">Dispatch reference<input name="dispatchNumber" required maxLength={64} placeholder="DN-001" className="mt-1 block w-full rounded border border-slate-300 px-2 py-1 font-normal" /></label>{order.lines.filter((line) => line.reservation?.status === "ACTIVE" && line.reservation.quantity.gt(line.reservation.fulfilledQuantity)).map((line) => { const remaining = line.reservation!.quantity.minus(line.reservation!.fulfilledQuantity); return <label key={line.id} className="text-xs text-slate-600"><input type="hidden" name="salesOrderLineId" value={line.id} />{line.description} · remaining {remaining.toString()}<input name={`quantity_${line.id}`} required type="number" min="0.0001" max={remaining.toString()} step="0.0001" defaultValue={remaining.toString()} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900" /></label>; })}<button className="rounded-md bg-emerald-800 px-2 py-1.5 text-xs font-semibold text-white">Post dispatch</button></form>}</td></tr>)}</tbody></table></div>}
      <p className="mt-6 text-xs text-slate-400">Drafts are organization-scoped and audited. Inventory reservations, dispatch, invoicing and financial posting are separate controlled workflows.</p>
    </main>
  );
}