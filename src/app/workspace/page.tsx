import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";

export default async function WorkspacePage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-5 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <Link href="/" className="text-sm font-medium text-emerald-800">Padda</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">{tenant.organizationName}</h1>
          <p className="mt-1 text-sm text-slate-500">/{tenant.organizationSlug} · Business workspace</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/account/profile" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">My profile</Link>
          <Link href="/account/preferences" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Experience</Link>
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">Workspace active</span>
        </div>
      </header>
      <section className="mt-8 rounded-2xl bg-emerald-950 p-7 text-white">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">Your workspace is ready</p>
        <h2 className="mt-3 text-2xl font-semibold">A secure foundation for connected operations.</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-emerald-100/75">Your organization and owner membership are active. Operational modules will appear here as their end-to-end workflows are completed.</p>
      </section>
      <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          ["Inventory", "Products, warehouses and stock movements", "Foundation services", "/workspace/inventory"],
          ["Finance", "Accounts, journals and financial controls", "In development"],
          ["Sales", "Customers, orders and invoicing", "Planned"],
          ["Procurement", "Suppliers and purchasing", "Planned"],
          ["People", "Team and workforce operations", "Planned"],
          ["Administration", "Members, roles and access control", "Next workflow"],
        ].map(([name, detail, status]) => (
          <article key={name} className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">{status}</p>
            <h3 className="mt-3 font-semibold">{name}</h3>
            <p className="mt-1 text-sm leading-5 text-slate-500">{detail}</p>
            {name === "Inventory" && <Link href="/workspace/inventory" className="mt-4 inline-flex text-sm font-semibold text-emerald-800">Open inventory →</Link>}
          </article>
        ))}
      </section>
      <p className="mt-8 text-xs text-slate-400">Signed in as {session.user.email}</p>
    </main>
  );
}
