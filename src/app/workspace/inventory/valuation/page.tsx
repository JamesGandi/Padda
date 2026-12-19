import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listInventoryValuationSummary } from "@/modules/inventory/valuation-report";

function money(value: string, currency: string) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export default async function InventoryValuationPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  let report;
  try {
    report = await listInventoryValuationSummary(tenant);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) {
      return (
        <main className="mx-auto max-w-5xl px-5 py-10">
          <Link href="/workspace/inventory" className="text-sm font-medium text-emerald-800">← Back to inventory</Link>
          <h1 className="mt-4 text-2xl font-bold">Inventory valuation</h1>
          <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role does not have permission to view financial valuation records.</p>
        </main>
      );
    }
    throw error;
  }

  const totalValue = report.rows.reduce((sum, row) => sum + Number(row.carryingValue), 0);
  const totalQuantity = report.rows.reduce((sum, row) => sum + Number(row.quantity), 0);

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace/inventory" className="text-sm font-medium text-emerald-800">← {tenant.organizationName} / Inventory</Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">Inventory valuation</h1>
        <p className="mt-1 text-sm text-slate-500">Current carrying value derived from posted stock valuation entries. Historical entries retain the costing method used when posted.</p>
      </header>

      <section className="mb-8 grid gap-4 sm:grid-cols-2">
        <article className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Net quantity represented</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{totalQuantity.toLocaleString("en-NG", { maximumFractionDigits: 4 })}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Net carrying value</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{money(String(totalValue), report.currency)}</p>
        </article>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold">By product and warehouse</h2>
          <p className="mt-1 text-xs text-slate-500">Signed valuation totals; negative balances remain visible for investigation.</p>
        </div>
        {report.rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No valued stock movements have been posted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">SKU / Product</th>
                  <th className="px-5 py-3 font-semibold">Warehouse</th>
                  <th className="px-5 py-3 text-right font-semibold">Quantity</th>
                  <th className="px-5 py-3 text-right font-semibold">Carrying value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((row) => (
                  <tr key={row.product.id + ":" + row.warehouse.id}>
                    <td className="px-5 py-3">
                      <p className="font-mono text-xs text-slate-500">{row.product.sku}</p>
                      <p className="font-medium text-slate-900">{row.product.name}</p>
                    </td>
                    <td className="px-5 py-3 text-slate-600">{row.warehouse.code} — {row.warehouse.name}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{row.quantity?.toString() ?? "0"} {row.product.unit}</td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums">{money(row.carryingValue?.toString() ?? "0", row.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="mt-4 text-xs leading-5 text-slate-500">This is an inventory subledger report, not a general-ledger trial balance. Accounting integration and period-end reconciliation will be added with the finance module.</p>
    </main>
  );
}
