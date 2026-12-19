const modules = [
  { name: "Finance", detail: "Accounts, invoices, payments and reporting", icon: "₦", status: "Foundation" },
  { name: "Sales", detail: "Customers, quotations, orders and POS", icon: "↗", status: "Planned" },
  { name: "Inventory", detail: "Products, warehouses and stock movement", icon: "▦", status: "Planned" },
  { name: "Procurement", detail: "Suppliers, purchase orders and receiving", icon: "⇄", status: "Planned" },
  { name: "CRM", detail: "Leads, opportunities and customer activity", icon: "◎", status: "Planned" },
  { name: "People", detail: "Employees, leave and payroll foundations", icon: "♙", status: "Planned" },
];

export default function Home() {
  return (
    <main className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white p-6 lg:block">
        <div className="mb-10 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-800 text-lg font-bold text-white">N</div>
          <div><div className="font-bold tracking-tight">NexusERP</div><div className="text-xs text-slate-500">Business workspace</div></div>
        </div>
        <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Workspace</div>
        <nav className="space-y-1 text-sm">
          <a className="block rounded-lg bg-emerald-50 px-3 py-2.5 font-semibold text-emerald-900" href="/">Overview</a>
          {["Finance", "Sales", "Inventory", "Procurement", "CRM", "People", "Reports", "Settings"].map(item => <a key={item} className="block rounded-lg px-3 py-2.5 text-slate-600 hover:bg-slate-50" href="#modules">{item}</a>)}
        </nav>
        <div className="absolute bottom-6 left-6 right-6 rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-500">A connected view of your business. Modules will become available as they are implemented.</div>
      </aside>

      <section className="mx-auto max-w-7xl px-5 py-7 lg:ml-64 lg:px-10">
        <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
          <div><p className="text-sm text-slate-500">Workspace / Overview</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Good business starts with clarity.</h1></div>
          <div className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm text-slate-600">Demo workspace <span className="ml-2 inline-block h-2 w-2 rounded-full bg-amber-400" /></div>
        </header>

        <div className="mb-8 overflow-hidden rounded-2xl bg-emerald-950 p-7 text-white md:p-9">
          <div className="max-w-2xl">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">NexusERP platform</p>
            <h2 className="text-3xl font-semibold leading-tight md:text-4xl">Every part of your business, working together.</h2>
            <p className="mt-4 max-w-xl text-sm leading-6 text-emerald-100/75">A unified operating system for finance, sales, stock, purchasing and people. We are building the foundations module by module.</p>
          </div>
          <div className="mt-8 flex flex-wrap gap-3"><span className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-emerald-950">Platform foundation</span><span className="rounded-lg border border-white/20 px-4 py-2 text-sm text-emerald-100">Multi-company ready architecture</span></div>
        </div>

        <div className="mb-4 flex items-end justify-between"><div><h2 className="text-lg font-bold">Business modules</h2><p className="mt-1 text-sm text-slate-500">One workspace, connected capabilities.</p></div><span className="text-xs text-slate-400">Phase 1 · Product foundation</span></div>
        <div id="modules" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map(module => <article key={module.name} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/40">
            <div className="mb-5 flex items-center justify-between"><div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-xl text-emerald-800">{module.icon}</div><span className={module.status === "Foundation" ? "rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800" : "rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-500"}>{module.status}</span></div>
            <h3 className="font-semibold">{module.name}</h3><p className="mt-1 text-sm leading-5 text-slate-500">{module.detail}</p>
          </article>)}
        </div>
        <footer className="mt-10 border-t border-slate-200 py-5 text-xs text-slate-400">NexusERP · Early development build · Not for production use</footer>
      </section>
    </main>
  );
}