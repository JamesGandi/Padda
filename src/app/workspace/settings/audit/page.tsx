import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listOrganizationAuditEvents } from "@/modules/organizations/audit-history";

function dateLabel(value: Date) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(value);
}

export default async function AuditHistoryPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  let events;
  try { events = await listOrganizationAuditEvents(tenant); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) return <main className="mx-auto max-w-5xl px-5 py-10"><Link href="/workspace/settings/members" className="text-sm font-medium text-emerald-800">← People and access</Link><h1 className="mt-4 text-2xl font-bold">Audit history</h1><p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role does not have permission to view organization audit history.</p></main>;
    throw error;
  }
  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6"><Link href="/workspace/settings/members" className="text-sm font-medium text-emerald-800">← People and access</Link><h1 className="mt-3 text-2xl font-bold tracking-tight">Audit history</h1><p className="mt-1 text-sm text-slate-500">Recent recorded actions in {tenant.organizationName}. Only this organization’s events are shown.</p></header>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold">Recent activity</h2><p className="mt-1 text-xs text-slate-500">Showing up to 100 most recent events.</p></div>
        {events.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">No audit events have been recorded yet.</p> : <div className="divide-y divide-slate-100">{events.map((event) => <article key={event.id} className="px-5 py-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium text-slate-900">{event.action}</p><p className="mt-1 text-sm text-slate-500">{event.entityType}{event.entityId ? ` · ${event.entityId}` : ""}</p><p className="mt-1 text-xs text-slate-500">Actor: {event.actor?.name?.trim() || event.actor?.email || "System"}</p></div><time className="text-xs text-slate-500">{dateLabel(event.occurredAt)}</time></div></article>)}</div>}
      </section>
    </main>
  );
}
