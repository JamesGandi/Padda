import Link from "next/link";
import { redirect } from "next/navigation";
import { InventoryCostingMethod, StockMovementType } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listProducts } from "@/modules/inventory/products";
import { listWarehouses } from "@/modules/inventory/warehouses";
import { listStockMovements } from "@/modules/inventory/stock-movements";
import { listStockBalances } from "@/modules/inventory/stock-balance";
import { getOrganizationCostingMethod } from "@/modules/inventory/costing-policy";
import { createProductAction, createWarehouseAction, createStockMovementAction, postOpeningStockAction, transferStockAction, updateProductAction, archiveProductAction, updateWarehouseAction, archiveWarehouseAction, reconcileStockAction, setCostingMethodAction } from "./actions";

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 text-sm text-slate-500">{description}</p>
    </div>
  );
}

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; archived?: string; reconciled?: string; productId?: string; warehouseId?: string; type?: string }> };

const messages: Record<string, string> = {
  "product-fields": "Enter a product SKU, name and unit.",
  "product-sku": "That SKU is already used by another product in this organization.",
  "warehouse-fields": "Enter a warehouse code and name.",
  "warehouse-code": "That warehouse code is already used in this organization.",
  forbidden: "Your role does not allow that operation.",
  "movement-fields": "Choose a product and warehouse, then enter valid quantity and unit-cost values.",
  "movement-cost": "A unit cost is required for positive stock adjustments.",
  "opening-stock-fields": "Enter a product, warehouse, positive opening quantity, unit cost and reference.",
  "transfer-fields": "Choose a product, source, destination and a valid quantity.",
  "transfer-same-warehouse": "Choose two different warehouses for a transfer.",
  "reconciliation-fields": "Choose a product and warehouse, then enter a valid non-negative physical count.",
  "reconciliation-cost": "A valid surplus unit cost is required when the physical count is higher than recorded stock.",
  "costing-fields": "Choose a costing method and provide a reason of at least five characters.",
};

export default async function InventoryPage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  const params = await searchParams;
  const errorMessage = params.error ? messages[params.error] : undefined;
  const successMessage = params.reconciled === "adjusted"
    ? "Physical count reconciled. The stock difference was posted as an audited adjustment."
    : params.reconciled === "unchanged"
      ? "Physical count matches the ledger. No stock adjustment was necessary."
      : params.updated === "product"
    ? "Product updated successfully."
    : params.updated === "warehouse"
      ? "Warehouse updated successfully."
      : params.updated === "costing"
        ? "Inventory costing policy updated. Historical valuation has not been rewritten."
        : params.archived === "product"
        ? "Product archived successfully."
        : params.archived === "warehouse"
          ? "Warehouse archived successfully."
          : params.created === "product"
    ? "Product created successfully."
    : params.created === "warehouse"
      ? "Warehouse created successfully."
      : params.created === "movement"
        ? "Stock movement posted successfully."
        : params.created === "transfer"
          ? "Warehouse transfer posted successfully."
          : params.created === "opening-stock"
            ? "Opening stock balance posted and valued successfully."
            : undefined;

  const movementType = Object.values(StockMovementType).includes(params.type as StockMovementType)
    ? params.type as StockMovementType
    : undefined;

  const canManageProducts = hasPermission(tenant, PERMISSIONS.productsManage);
  const canManageWarehouses = hasPermission(tenant, PERMISSIONS.warehousesManage);
  const canReadProducts = hasPermission(tenant, PERMISSIONS.productsRead);
  const canReadWarehouses = hasPermission(tenant, PERMISSIONS.warehousesRead);
  const canReadStock = hasPermission(tenant, PERMISSIONS.stockRead);
  const canReceiveStock = hasPermission(tenant, PERMISSIONS.stockReceive);
  const canIssueStock = hasPermission(tenant, PERMISSIONS.stockIssue);
  const canAdjustStock = hasPermission(tenant, PERMISSIONS.stockAdjust);
  const canManageCosting = hasPermission(tenant, PERMISSIONS.financeManage) && hasPermission(tenant, PERMISSIONS.financeRead);

  const [products, warehouses, movements, balances] = await Promise.all([
    canReadProducts ? listProducts(tenant, { take: 100 }) : Promise.resolve([]),
    canReadWarehouses ? listWarehouses(tenant, { take: 100 }) : Promise.resolve([]),
    canReadStock ? listStockMovements(tenant, { take: 100, productId: params.productId, warehouseId: params.warehouseId, type: movementType }) : Promise.resolve([]),
    canReadStock ? listStockBalances(tenant) : Promise.resolve([]),
  ]);
  const organizationCostingMethod = canManageCosting
    ? await getOrganizationCostingMethod(tenant)
    : null;

  return (
    <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">Inventory</h1>
          <p className="mt-1 text-sm text-slate-500">Products, storage locations and the stock movement ledger.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {hasPermission(tenant, PERMISSIONS.financeRead) && (
            <Link href="/workspace/inventory/valuation" className="rounded-lg border border-emerald-800 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">View valuation report</Link>
          )}
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">Tenant-secured view</span>
        </div>
      </header>

      {errorMessage && <p role="alert" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{errorMessage}</p>}
      {successMessage && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{successMessage}</p>}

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

      {canManageCosting && (
        <section className="mb-8">
          <SectionHeading title="Inventory costing policy" description="Choose the default valuation method. Product overrides can use a different method or inherit this default." />
          <div className="grid gap-4 lg:grid-cols-2">
            <form action={setCostingMethodAction} className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold">Organization default</h3>
              <p className="mt-1 text-sm text-slate-500">Currently: {organizationCostingMethod === InventoryCostingMethod.FIFO ? "FIFO" : "Moving weighted average"}</p>
              <label className="mt-3 block text-xs font-semibold text-slate-600">Default costing method
                <select name="method" defaultValue={organizationCostingMethod ?? InventoryCostingMethod.WEIGHTED_AVERAGE} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                  <option value={InventoryCostingMethod.WEIGHTED_AVERAGE}>Moving weighted average</option>
                  <option value={InventoryCostingMethod.FIFO}>FIFO</option>
                </select>
              </label>
              <label className="mt-3 block text-xs font-semibold text-slate-600">Reason for change
                <input name="reason" required minLength={5} maxLength={500} placeholder="Document why this policy is being set" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
              </label>
              <button type="submit" className="mt-3 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Save organization default</button>
            </form>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold">Product-level overrides</h3>
              <p className="mt-1 text-sm text-slate-500">Products without an override inherit the organization default.</p>
              {!canReadProducts || products.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No visible products available for overrides.</p>
              ) : (
                <div className="mt-3 max-h-80 space-y-3 overflow-y-auto">
                  {products.map((product) => (
                    <form key={product.id} action={setCostingMethodAction} className="grid gap-2 border-t border-slate-100 pt-3">
                      <input type="hidden" name="productId" value={product.id} />
                      <p className="text-sm font-medium">{product.sku} — {product.name}</p>
                      <select name="method" defaultValue={product.costingMethod ?? "INHERIT"} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                        <option value="INHERIT">Inherit organization default</option>
                        <option value={InventoryCostingMethod.WEIGHTED_AVERAGE}>Moving weighted average</option>
                        <option value={InventoryCostingMethod.FIFO}>FIFO</option>
                      </select>
                      <input name="reason" required minLength={5} maxLength={500} placeholder="Reason for this policy" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      <button type="submit" className="justify-self-start rounded-lg border border-emerald-800 px-3 py-2 text-xs font-semibold text-emerald-800">Save product policy</button>
                    </form>
                  ))}
                </div>
              )}
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">These settings determine the costing method for future valued movements. Posted valuation entries retain their original method and values; changing policy never rewrites historical postings.</p>
        </section>
      )}

      <section className="mb-8">
        <SectionHeading title="Product catalogue" description="The active product records available in this organization." />
        {canManageProducts && (
          <form action={createProductAction} className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[1fr_2fr_100px_auto] sm:items-end">
            <label className="text-xs font-semibold text-slate-600">SKU
              <input name="sku" required maxLength={64} placeholder="SKU-001" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Product name
              <input name="name" required maxLength={160} placeholder="Product name" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Unit
              <input name="unit" required maxLength={24} defaultValue="pcs" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Add product</button>
          </form>
        )}
        {!canReadProducts ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view products.</div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No products have been added to this workspace yet.</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 font-semibold">SKU</th><th className="px-4 py-3 font-semibold">Product</th><th className="px-4 py-3 font-semibold">Unit</th><th className="px-4 py-3 font-semibold">Created</th>{canManageProducts && <th className="px-4 py-3 font-semibold">Manage</th>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((product) => (
                  <tr key={product.id}>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{product.sku}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{product.name}</td>
                    <td className="px-4 py-3 text-slate-600">{product.unit}</td>
                    <td className="px-4 py-3 text-slate-500">{product.createdAt.toLocaleDateString()}</td>
                    {canManageProducts && <td className="px-4 py-3">
                      <details className="min-w-52">
                        <summary className="cursor-pointer text-xs font-semibold text-emerald-800">Edit / archive</summary>
                        <form action={updateProductAction} className="mt-3 grid gap-2">
                          <input type="hidden" name="productId" value={product.id} />
                          <label className="text-xs text-slate-600">SKU<input name="sku" required maxLength={64} defaultValue={product.sku} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                          <label className="text-xs text-slate-600">Name<input name="name" required maxLength={160} defaultValue={product.name} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                          <label className="text-xs text-slate-600">Unit<input name="unit" required maxLength={24} defaultValue={product.unit} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                          <button type="submit" className="rounded bg-emerald-800 px-3 py-2 text-xs font-semibold text-white">Save changes</button>
                        </form>
                        <form action={archiveProductAction} className="mt-2">
                          <input type="hidden" name="productId" value={product.id} />
                          <button type="submit" className="rounded border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">Archive product</button>
                        </form>
                      </details>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mb-8">
        <SectionHeading title="Warehouses" description="Storage locations registered for this organization." />
        {canManageWarehouses && (
          <form action={createWarehouseAction} className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-[120px_1fr_1fr_auto] md:items-end">
            <label className="text-xs font-semibold text-slate-600">Code
              <input name="code" required maxLength={32} placeholder="WH-01" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Warehouse name
              <input name="name" required maxLength={120} placeholder="Main warehouse" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Address (optional)
              <input name="address" maxLength={240} placeholder="Location" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Add warehouse</button>
          </form>
        )}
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
                {canManageWarehouses && <details className="mt-3 border-t border-slate-100 pt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-emerald-800">Edit / archive</summary>
                  <form action={updateWarehouseAction} className="mt-3 grid gap-2">
                    <input type="hidden" name="warehouseId" value={warehouse.id} />
                    <label className="text-xs text-slate-600">Code<input name="code" required maxLength={32} defaultValue={warehouse.code} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Name<input name="name" required maxLength={120} defaultValue={warehouse.name} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Address<input name="address" maxLength={240} defaultValue={warehouse.address ?? ""} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                    <button type="submit" className="rounded bg-emerald-800 px-3 py-2 text-xs font-semibold text-white">Save changes</button>
                  </form>
                  <form action={archiveWarehouseAction} className="mt-2">
                    <input type="hidden" name="warehouseId" value={warehouse.id} />
                    <button type="submit" className="rounded border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">Archive warehouse</button>
                  </form>
                </details>}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="mb-8">
        <SectionHeading title="Stock on hand" description="Current quantities calculated from the stock ledger, grouped by product and warehouse. Valued movements and their applicable ledger postings are committed atomically." />
        {!canReadStock ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view stock balances.</div>
        ) : balances.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No stock balances yet. Post an opening receipt or a valued adjustment to establish opening stock.</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 font-semibold">SKU</th><th className="px-4 py-3 font-semibold">Product</th><th className="px-4 py-3 font-semibold">Warehouse</th><th className="px-4 py-3 text-right font-semibold">On hand</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {balances.map((balance) => (
                  <tr key={`${balance.product.id}:${balance.warehouse.id}`}>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{balance.product.sku}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{balance.product.name}</td>
                    <td className="px-4 py-3 text-slate-600">{balance.warehouse.code} — {balance.warehouse.name}</td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums ${balance.quantity.isNegative() ? "text-rose-700" : "text-slate-900"}`}>{balance.quantity.toString()} {balance.product.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canAdjustStock && canReadProducts && canReadWarehouses && (
        <section className="mb-8">
          <SectionHeading title="Physical stock reconciliation" description="Enter a counted quantity. Padda compares it with the ledger and posts the quantity and financial variance together. A surplus requires its unit cost." />
          <form action={reconcileStockAction} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-semibold text-slate-600">Product
              <select name="productId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                {products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Warehouse
              <select name="warehouseId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Physical count
              <input name="countedQuantity" required inputMode="decimal" pattern="(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?" placeholder="0.0000" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Surplus unit cost (required only if count is higher)
              <input name="surplusUnitCost" inputMode="decimal" pattern="(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?" placeholder="e.g. 1250.00" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Reason / note (optional)
              <input name="note" maxLength={500} placeholder="Count reference or explanation" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
            <div className="flex items-end"><button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Reconcile</button></div>
          </form>
        </section>
      )}

      <section id="ledger">
        <SectionHeading title="Stock movement ledger" description="Filter the latest 100 ledger entries by product, warehouse or movement type." />
        {canReadStock && (
          <form method="get" className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4 sm:items-end">
            <label className="text-xs font-semibold text-slate-600">Product
              <select name="productId" defaultValue={params.productId ?? ""} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                <option value="">All products</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Warehouse
              <select name="warehouseId" defaultValue={params.warehouseId ?? ""} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                <option value="">All warehouses</option>
                {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Movement type
              <select name="type" defaultValue={movementType ?? ""} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                <option value="">All movement types</option>
                {Object.values(StockMovementType).map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            <div className="flex gap-2">
              <button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Apply filters</button>
              <Link href="/workspace/inventory#ledger" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Clear</Link>
            </div>
          </form>
        )}
        {(canReceiveStock || canIssueStock || canAdjustStock) && canReadProducts && canReadWarehouses && (
          <div className="mb-5 grid gap-4 lg:grid-cols-2">
            {(canIssueStock || canAdjustStock) && (
            <form action={createStockMovementAction} className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 font-semibold">Record stock movement</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-slate-600">Product
                  <select name="productId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                    {products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">Warehouse
                  <select name="warehouseId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                    {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">Movement type
                  <select name="type" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                    {canIssueStock && <option value="ISSUE">Internal-use issue (expense)</option>}
                    {canAdjustStock && <><option value="ADJUSTMENT_IN">Adjustment in</option><option value="ADJUSTMENT_OUT">Adjustment out</option></>}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">Quantity
                  <input name="quantity" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" placeholder="0.0000" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Unit cost (required for adjustment-in)
                  <input name="unitCost" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" placeholder="0.00" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Reference (optional)
                  <input name="reference" maxLength={120} placeholder="Delivery note / reference" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                </label>
              </div>
              <label className="mt-3 block text-xs font-semibold text-slate-600">Note (optional)
                <input name="note" maxLength={500} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
              </label>
              <button type="submit" className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Post movement</button>
            </form>
            )}

            {canReceiveStock && (
              <form action={postOpeningStockAction} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                <h3 className="mb-1 font-semibold">Opening stock balance</h3>
                <p className="mb-3 text-xs text-slate-600">Enter verified stock already held when first setting up this product in Padda. Padda values it using the active costing policy and posts Inventory against the configured opening-balance clearing equity account. Review and clear that account as part of opening-balance setup.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-600">Product
                    <select name="productId" required className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                      {products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">Warehouse
                    <select name="warehouseId" required className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                      {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">Opening quantity
                    <input name="quantity" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" placeholder="0.0000" className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">Opening unit cost
                    <input name="unitCost" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" placeholder="0.00" className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />
                  </label>
                  <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Opening reference
                    <input name="reference" required maxLength={100} placeholder="e.g. OPEN-2026-001" className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />
                  </label>
                </div>
                <label className="mt-3 block text-xs font-semibold text-slate-600">Note (optional)
                  <input name="note" maxLength={450} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />
                </label>
                <button type="submit" className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Post opening balance</button>
              </form>
            )}

            {canAdjustStock && (
              <form action={transferStockAction} className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-3 font-semibold">Transfer between warehouses</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Product
                    <select name="productId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                      {products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">From
                    <select name="sourceWarehouseId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                      {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">To
                    <select name="destinationWarehouseId" required className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal">
                      {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Quantity
                    <input name="quantity" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" placeholder="0.0000" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                  </label>
                </div>
                <label className="mt-3 block text-xs font-semibold text-slate-600">Note (optional)
                  <input name="note" maxLength={500} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                </label>
                <button type="submit" className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Post transfer</button>
              </form>
            )}
          </div>
        )}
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
