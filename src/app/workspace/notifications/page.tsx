import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { listMyNotifications } from "@/modules/notifications/notification-service";
import { markAllNotificationsReadAction, markNotificationReadAction } from "./actions";

function dateLabel(value: Date) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(value);
}

type Props = { searchParams: Promise<{ error?: string }> };

export default async function NotificationsPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }

  const [notifications, params] = await Promise.all([listMyNotifications(tenant, 100), searchParams]);
  const unread = notifications.filter((item) => !item.readAt).length;

  return <main className="mx-auto min-h-screen max-w-4xl px-5 py-10">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
      <div>
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← Business workspace</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Notifications</h1>
        <p className="mt-1 text-sm text-slate-500">Private updates for you in {tenant.organizationName}.</p>
      </div>
      {unread > 0 && <form action={markAllNotificationsReadAction}><button type="submit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Mark all as read</button></form>}
    </header>
    {params.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">That notification could not be found.</p>}
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <h2 className="font-semibold">Recent notifications</h2>
        <span className="text-xs text-slate-500">{unread} unread · latest 100</span>
      </div>
      {notifications.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">You have no notifications in this workspace yet.</p> : <div className="divide-y divide-slate-100">
        {notifications.map((item) => <article key={item.id} className={item.readAt ? "px-5 py-4" : "border-l-2 border-emerald-600 bg-emerald-50/40 px-5 py-4"}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-slate-900">{item.title}</h3>{!item.readAt && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Unread</span>}</div>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{item.body}</p>
              <p className="mt-2 text-xs text-slate-400">{item.type} · {dateLabel(item.createdAt)}</p>
            </div>
            {!item.readAt && <form action={markNotificationReadAction}><input type="hidden" name="notificationId" value={item.id}/><button type="submit" className="shrink-0 text-xs font-semibold text-emerald-800 hover:underline">Mark as read</button></form>}
          </div>
        </article>)}
      </div>}
    </section>
  </main>;
}
