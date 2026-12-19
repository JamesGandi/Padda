import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listProducts } from "@/modules/inventory/products";
import { listWarehouses } from "@/modules/inventory/warehouses";
import { listStockMovements } from "@/modules/inventory/stock-movements";

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 text-sm text-slate-500">{description}</p>
    </div>
  );
}

export default async function InventoryPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  const canReadProducts = hasPermission(tenant, PERMISSIONS.productsRead);
  const canReadWarehouses = hasPermission(tenant, PERMISSIONS.warehousesRead);
  const canReadStock = hasPermission(tenant, PERMISSIONS.stockRead);

  const [products, warehouses, movements] = await Promise.all([
    canReadProducts ? listProducts(tenant, { take: 100 }) : Promise.resolve([]),
    canReadWarehouses ? listWarehouses(tenant, { take: 100 }) : Promise.resolve([]),
    canReadStock ? listStockMovements(tenant, { take: 12 }) : Promise.resolve([]),
  ]);

  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">Inventory</h1>
          <p className="mt-1 text-sm text-slate-500">Products, storage locations and the stock movement ledger.</p>
        </div>
        <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">Tenant-secured view</span>
      </header>

      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Active products visible</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{canReadProducts ? products.length : "—"}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Active warehouses visible</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{canReadWarehouses ? warehouses.length : "—"}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Recent ledger entries</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{canReadStock ? movements.length : "—"}</p>
        </article>
      </section>

      <section className="mb-8">
        <SectionHeading title="Product catalogue" description="The active product records available in this organization." />
        {!canReadProducts ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view products.</div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No products have been added to this workspace yet.</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 font-semibold">SKU</th><th className="px-4 py-3 font-semibold">Product</th><th className="px-4 py-3 font-semibold">Unit</th><th className="px-4 py-3 font-semibold">Created</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((product) => (
                  <tr key={product.id}>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{product.sku}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{product.name}</td>
                    <td className="px-4 py-3 text-slate-600">{product.unit}</td>
                    <td className="px-4 py-3 text-slate-500">{product.createdAt.toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mb-8">
        <SectionHeading title="Warehouses" description="Storage locations registered for this organization." />
        {!canReadWarehouses ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view warehouses.</div>
        ) : warehouses.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No warehouses have been added to this workspace yet.</div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {warehouses.map((warehouse) => (
              <article key={warehouse.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="font-mono text-xs text-emerald-800">{warehouse.code}</p>
                <h3 className="mt-1 font-semibold">{warehouse.name}</h3>
                <p className="mt-1 text-sm text-slate-500">{warehouse.address || "No address recorded"}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeading title="Recent stock movements" description="Latest receipts, issues, adjustments and transfers recorded in the ledger." />
        {!canReadStock ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view stock movements.</div>
        ) : movements.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">The stock ledger is empty. Movements will appear here when recorded.</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 font-semibold">Date</th><th className="px-4 py-3 font-semibold">Type</th><th className="px-4 py-3 font-semibold">Product</th><th className="px-4 py-3 font-semibold">Warehouse</th><th className="px-4 py-3 text-right font-semibold">Quantity</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((movement) => (
                  <tr key={movement.id}>
                    <td className="px-4 py-3 text-slate-500">{movement.occurredAt.toLocaleDateString()}</td>
                    <td className="px-4 py-3"><span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">{movement.type.replaceAll("_", " ")}</span></td>
                    <td className="px-4 py-3"><span className="font-medium">{movement.product.name}</span><span className="ml-2 font-mono text-xs text-slate-400">{movement.product.sku}</span></td>
                    <td className="px-4 py-3 text-slate-600">{movement.warehouse.name}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{movement.quantity.toString()} {movement.product.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
