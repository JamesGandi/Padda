import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listCustomers, listSuppliers } from "@/modules/parties/business-contacts";
import { archiveCustomerAction, archiveSupplierAction, createCustomerAction, createSupplierAction, updateCustomerAction, updateSupplierAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; created?: string; archived?: string; updated?: string; q?: string }> };

export default async function PartiesPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canReadCustomers = hasPermission(tenant, PERMISSIONS.customersRead);
  const canManageCustomers = hasPermission(tenant, PERMISSIONS.customersManage);
  const canReadSuppliers = hasPermission(tenant, PERMISSIONS.suppliersRead);
  const canManageSuppliers = hasPermission(tenant, PERMISSIONS.suppliersManage);
  const [customers, suppliers] = await Promise.all([
    canReadCustomers ? listCustomers(tenant, params.q) : Promise.resolve([]),
    canReadSuppliers ? listSuppliers(tenant, params.q) : Promise.resolve([]),
  ]);
  const messages: Record<string, string> = { "customer-code": "That customer code is already in use.", "supplier-code": "That supplier code is already in use.", forbidden: "Your role does not allow that operation.", invalid: "The requested record could not be found." };
  const success = params.created === "customer" ? "Customer created." : params.created === "supplier" ? "Supplier created." : params.archived === "customer" ? "Customer archived." : params.archived === "supplier" ? "Supplier archived." : params.updated === "customer" ? "Customer updated." : params.updated === "supplier" ? "Supplier updated." : "";
  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Customers & suppliers</h1>
        <p className="mt-1 text-sm text-slate-500">Organization-owned business contacts for sales, purchasing and finance workflows.</p>
        <form method="get" className="mt-4 flex max-w-xl gap-2"><input name="q" defaultValue={params.q ?? ""} placeholder="Search code, name or email" aria-label="Search customers and suppliers" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Search</button>{params.q && <Link href="/workspace/parties" className="self-center text-sm text-emerald-800">Clear</Link>}</form>
      </header>
      {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{messages[params.error] ?? "Something went wrong."}</p>}
      {success && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}
      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <div className="mb-4 flex items-end justify-between"><div><h2 className="text-lg font-semibold">Customers</h2><p className="text-sm text-slate-500">People and organizations you sell to.</p></div><span className="text-sm text-slate-500">{canReadCustomers ? customers.length : "—"} active</span></div>
          {canManageCustomers && <form action={createCustomerAction} className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">Customer code<input name="code" required maxLength={64} placeholder="CUS-001" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Name<input name="name" required maxLength={160} placeholder="Customer name" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Email<input name="email" type="email" maxLength={254} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Phone<input name="phone" maxLength={40} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Address<input name="address" maxLength={500} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white sm:col-span-2">Add customer</button>
          </form>}
          {!canReadCustomers ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">You do not have permission to view customers.</p> : customers.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No active customers yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Code</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Contact</th>{canManageCustomers && <th className="px-3 py-3">Action</th>}</tr></thead><tbody className="divide-y divide-slate-100">{customers.map((row) => <tr key={row.id}><td className="px-3 py-3 font-mono text-xs">{row.code}</td><td className="px-3 py-3 font-medium">{canManageCustomers ? <details><summary className="cursor-pointer">{row.name}</summary><form action={updateCustomerAction} className="mt-2 grid min-w-56 gap-2"><input type="hidden" name="customerId" value={row.id} /><input name="code" required defaultValue={row.code} aria-label="Customer code" className="rounded border px-2 py-1 text-xs" /><input name="name" required defaultValue={row.name} aria-label="Customer name" className="rounded border px-2 py-1 text-xs" /><input name="email" type="email" defaultValue={row.email ?? ""} aria-label="Customer email" className="rounded border px-2 py-1 text-xs" /><input name="phone" defaultValue={row.phone ?? ""} aria-label="Customer phone" className="rounded border px-2 py-1 text-xs" /><input name="taxId" defaultValue={row.taxId ?? ""} aria-label="Customer tax ID" placeholder="Tax ID" className="rounded border px-2 py-1 text-xs" /><input name="address" defaultValue={row.address ?? ""} aria-label="Customer address" placeholder="Address" className="rounded border px-2 py-1 text-xs" /><textarea name="notes" defaultValue={row.notes ?? ""} aria-label="Customer notes" placeholder="Notes" className="rounded border px-2 py-1 text-xs" /><button className="text-left text-xs font-semibold text-emerald-800">Save changes</button></form></details> : row.name}</td><td className="px-3 py-3 text-slate-500">{row.email || row.phone || "—"}</td>{canManageCustomers && <td className="px-3 py-3"><form action={archiveCustomerAction}><input type="hidden" name="customerId" value={row.id} /><button className="text-xs font-semibold text-rose-700">Archive</button></form></td>}</tr>)}</tbody></table></div>}
        </section>
        <section>
          <div className="mb-4 flex items-end justify-between"><div><h2 className="text-lg font-semibold">Suppliers</h2><p className="text-sm text-slate-500">People and organizations you buy from.</p></div><span className="text-sm text-slate-500">{canReadSuppliers ? suppliers.length : "—"} active</span></div>
          {canManageSuppliers && <form action={createSupplierAction} className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">Supplier code<input name="code" required maxLength={64} placeholder="SUP-001" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Name<input name="name" required maxLength={160} placeholder="Supplier name" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Email<input name="email" type="email" maxLength={254} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600">Phone<input name="phone" maxLength={40} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Address<input name="address" maxLength={500} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" /></label>
            <button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white sm:col-span-2">Add supplier</button>
          </form>}
          {!canReadSuppliers ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">You do not have permission to view suppliers.</p> : suppliers.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No active suppliers yet.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Code</th><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Contact</th>{canManageSuppliers && <th className="px-3 py-3">Action</th>}</tr></thead><tbody className="divide-y divide-slate-100">{suppliers.map((row) => <tr key={row.id}><td className="px-3 py-3 font-mono text-xs">{row.code}</td><td className="px-3 py-3 font-medium">{canManageSuppliers ? <details><summary className="cursor-pointer">{row.name}</summary><form action={updateSupplierAction} className="mt-2 grid min-w-56 gap-2"><input type="hidden" name="supplierId" value={row.id} /><input name="code" required defaultValue={row.code} aria-label="Supplier code" className="rounded border px-2 py-1 text-xs" /><input name="name" required defaultValue={row.name} aria-label="Supplier name" className="rounded border px-2 py-1 text-xs" /><input name="email" type="email" defaultValue={row.email ?? ""} aria-label="Supplier email" className="rounded border px-2 py-1 text-xs" /><input name="phone" defaultValue={row.phone ?? ""} aria-label="Supplier phone" className="rounded border px-2 py-1 text-xs" /><input name="taxId" defaultValue={row.taxId ?? ""} aria-label="Supplier tax ID" placeholder="Tax ID" className="rounded border px-2 py-1 text-xs" /><input name="address" defaultValue={row.address ?? ""} aria-label="Supplier address" placeholder="Address" className="rounded border px-2 py-1 text-xs" /><textarea name="notes" defaultValue={row.notes ?? ""} aria-label="Supplier notes" placeholder="Notes" className="rounded border px-2 py-1 text-xs" /><button className="text-left text-xs font-semibold text-emerald-800">Save changes</button></form></details> : row.name}</td><td className="px-3 py-3 text-slate-500">{row.email || row.phone || "—"}</td>{canManageSuppliers && <td className="px-3 py-3"><form action={archiveSupplierAction}><input type="hidden" name="supplierId" value={row.id} /><button className="text-xs font-semibold text-rose-700">Archive</button></form></td>}</tr>)}</tbody></table></div>}
        </section>
      </div>
      <p className="mt-8 text-xs text-slate-400">Records are scoped to this organization. Archiving preserves historical references for downstream transactions.</p>
    </main>
  );
}