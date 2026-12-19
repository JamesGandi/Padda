import Link from "next/link";

const modules = [
  { name: "Inventory", detail: "Product catalogue, warehouses, stock ledger and transfers", status: "Service foundation", tone: "green" },
  { name: "Finance", detail: "Accounts, invoices, payments and financial reporting", status: "Next domain", tone: "neutral" },
  { name: "Sales", detail: "Customers, quotations, orders and point of sale", status: "Planned", tone: "neutral" },
  { name: "Procurement", detail: "Suppliers, purchase orders and goods receiving", status: "Planned", tone: "neutral" },
  { name: "CRM", detail: "Leads, opportunities and customer activity", status: "Planned", tone: "neutral" },
  { name: "People", detail: "Employee operations, leave and payroll foundations", status: "Planned", tone: "neutral" },
];

export default function Home() {
  return (
    <main className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white p-6 lg:block">
        <Link href="/" className="mb-10 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-800 text-lg font-bold text-white">N</div>
          <div><div className="font-bold tracking-tight">Padda</div><div className="text-xs text-slate-500">Business operating platform</div></div>
        </Link>
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Workspace</p>
        <nav className="space-y-1 text-sm">
          <Link className="block rounded-lg bg-emerald-50 px-3 py-2.5 font-semibold text-emerald-900" href="/">Overview</Link>
          <Link className="block rounded-lg px-3 py-2.5 text-slate-500" href="#modules">Business modules</Link>
          <Link className="block rounded-lg px-3 py-2.5 text-slate-400" href="#readiness">Setup & readiness</Link>
        </nav>
        <div className="absolute bottom-6 left-6 right-6 rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-500">A modular foundation for running connected business operations.</div>
      </aside>

      <section className="mx-auto max-w-7xl px-5 py-7 lg:ml-64 lg:px-10">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div><p className="text-sm text-slate-500">Workspace / Overview</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Business operations, connected.</h1></div>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">Development preview</span>
        </header>

        <section className="mb-8 overflow-hidden rounded-2xl bg-emerald-950 p-7 text-white md:p-9">
          <div className="max-w-2xl">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">Padda platform</p>
            <h2 className="text-3xl font-semibold leading-tight md:text-4xl">One reliable foundation for your entire business.</h2>
            <p className="mt-4 max-w-xl text-sm leading-6 text-emerald-100/75">A modular ERP built around shared business data, traceable operations and secure company workspaces. The platform is being implemented in stages.</p>
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/onboarding" className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-50">Set up a workspace →</Link>
            <span className="rounded-lg border border-white/20 px-4 py-2 text-sm text-emerald-100">Multi-tenant foundation</span>
            <span className="rounded-lg border border-white/20 px-4 py-2 text-sm text-emerald-100">Modular architecture</span>
            <span className="rounded-lg border border-white/20 px-4 py-2 text-sm text-emerald-100">Auditable operations</span>
          </div>
        </section>

        <section id="readiness" className="mb-9 grid gap-4 md:grid-cols-2">
          <article className="rounded-xl border border-amber-200 bg-amber-50/70 p-5">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-900"><span className="h-2 w-2 rounded-full bg-amber-500" /> Workspace setup required</div>
            <p className="text-sm leading-6 text-amber-900/75">Create a company workspace to establish your organization, owner membership and access boundary. Verified sign-in is still being integrated; workspace creation is available once a trusted session is present.</p>
          </article>
          <article className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="mb-2 text-sm font-semibold text-slate-900">Current engineering focus</p>
            <p className="text-sm leading-6 text-slate-500">Completing the secure identity and organization foundation, then connecting the inventory services to usable workflows.</p>
          </article>
        </section>

        <div className="mb-4 flex items-end justify-between gap-4">
          <div><h2 className="text-lg font-bold">Business modules</h2><p className="mt-1 text-sm text-slate-500">Capabilities are released only when their workflows are ready.</p></div>
          <span className="hidden text-xs text-slate-400 sm:inline">Product roadmap</span>
        </div>
        <div id="modules" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map((module) => (
            <article key={module.name} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/40">
              <div className="mb-5 flex items-center justify-between">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-lg font-semibold text-emerald-800">{module.name.slice(0, 1)}</div>
                <span className={module.tone === "green" ? "rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800" : "rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-500"}>{module.status}</span>
              </div>
              <h3 className="font-semibold">{module.name}</h3>
              <p className="mt-1 text-sm leading-5 text-slate-500">{module.detail}</p>
            </article>
          ))}
        </div>
        <footer className="mt-10 border-t border-slate-200 py-5 text-xs text-slate-400">Padda · Development preview · No production business data</footer>
      </section>
    </main>
  );
}
