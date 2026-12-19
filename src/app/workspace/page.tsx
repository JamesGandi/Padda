import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { listMyOrganizations } from "@/modules/organizations/current-user";
import { switchOrganizationAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string }> };

export default async function WorkspacePage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  const params = await searchParams;
  const organizations = await listMyOrganizations();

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
        <div className="flex flex-wrap items-center gap-3">
          {organizations.length > 1 && (
            <form action={switchOrganizationAction} className="flex items-center gap-2">
              <label className="sr-only" htmlFor="organizationId">Switch organization</label>
              <select id="organizationId" name="organizationId" defaultValue={tenant.organizationId} className="max-w-52 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                {organizations.map(({ organization }) => (
                  <option key={organization.id} value={organization.id}>{organization.name}</option>
                ))}
              </select>
              <button type="submit" className="rounded-lg border border-emerald-800 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">Switch</button>
            </form>
          )}
          <Link href="/workspace/personal" className="rounded-lg border border-emerald-200 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">Personal workspace</Link>
          <Link href="/account/profile" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">My profile</Link>
          <Link href="/account/preferences" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Experience</Link>
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">Workspace active</span>
        </div>
      </header>
      {params.error === "organization" && <p role="alert" className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">That organization could not be selected. Confirm that you have an active membership.</p>}

      <section className="mt-8 rounded-2xl bg-emerald-950 p-7 text-white">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">Your workspace is ready</p>
        <h2 className="mt-3 text-2xl font-semibold">A secure foundation for connected operations.</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-emerald-100/75">Your organization and owner membership are active. Operational modules will appear here as their end-to-end workflows are completed.</p>
      </section>
      <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          ["Inventory", "Products, warehouses and stock movements", "Foundation services", "/workspace/inventory"],
          ["Customers & suppliers", "Business contact master data for sales and purchasing", "Foundation services", "/workspace/parties"],
          ["Finance", "Accounts receivable, customer payments and financial controls", "Accounts receivable", "/workspace/finance/receivables"],
          ["Sales", "Draft orders and customer transactions", "In development", "/workspace/sales"],
          ["Procurement", "Supplier purchase orders and purchasing", "Draft orders", "/workspace/procurement"],
          ["People", "Team and workforce operations", "Planned", ""],
          ["Administration", "Members, roles and access control", "Member directory", "/workspace/settings/members"],
        ].map(([name, detail, status, href]) => (
          <article key={name} className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">{status}</p>
            <h3 className="mt-3 font-semibold">{name}</h3>
            <p className="mt-1 text-sm leading-5 text-slate-500">{detail}</p>
            {href && <Link href={href} className="mt-4 inline-flex text-sm font-semibold text-emerald-800">{name === "Inventory" ? "Open inventory" : name === "Customers & suppliers" ? "Manage contacts" : name === "Sales" ? "Open sales" : name === "Procurement" ? "Open procurement" : name === "Finance" ? "Open receivables" : "Manage members"} →</Link>}
          </article>
        ))}
      </section>
      <p className="mt-8 text-xs text-slate-400">Signed in as {session.user.email}</p>
    </main>
  );
}
