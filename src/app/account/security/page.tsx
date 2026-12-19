import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { listActiveSessions } from "@/modules/identity/sessions";
import { revokeOtherSessionAction, revokeAllOtherSessionsAction } from "./actions";

type Props = { searchParams: Promise<{ revoked?: string; error?: string }> };

function deviceLabel(userAgent: string | null) {
  if (!userAgent) return "Unknown device";
  if (/iPhone|iPad/i.test(userAgent)) return "Apple mobile device";
  if (/Android/i.test(userAgent)) return "Android device";
  if (/Windows/i.test(userAgent)) return "Windows computer";
  if (/Macintosh|Mac OS/i.test(userAgent)) return "Mac computer";
  if (/Linux/i.test(userAgent)) return "Linux computer";
  return "Browser session";
}

function formatDate(value: Date) {
  return value.toLocaleString("en-NG", { timeZone: "Africa/Lagos" });
}

export default async function AccountSecurityPage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");
  const [sessions, params] = await Promise.all([
    listActiveSessions(session.userId, session.id),
    searchParams,
  ]);

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/account/profile" className="text-sm font-medium text-emerald-800">← Padda ID profile</Link>
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-emerald-700">Padda ID</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Security and sessions</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">Review devices signed in to your Padda identity. You can end sessions you no longer recognize. Your current session is protected from remote revocation here.</p>
      </header>

      {params.revoked === "1" && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">The selected session has been signed out.</p>}
      {params.revoked === "all" && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">All other sessions have been signed out.</p>}
      {params.error === "session" && <p role="alert" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">That session could not be revoked. Refresh the page and try again.</p>}

      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">Signed-in devices</h2>
            <p className="mt-1 text-sm text-slate-500">{sessions.length} active {sessions.length === 1 ? "session" : "sessions"}</p>
          </div>
          {sessions.some(item => !item.isCurrent) && (
            <form action={revokeAllOtherSessionsAction}>
              <button type="submit" className="rounded-lg border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Sign out other devices</button>
            </form>
          )}
        </div>
        <ul className="mt-5 divide-y divide-slate-100">
          {sessions.map(item => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{deviceLabel(item.userAgent)} {item.isCurrent && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">This device</span>}</p>
                <p className="mt-1 break-all text-xs text-slate-500">{item.userAgent ?? "Device details unavailable"}</p>
                {item.ipAddress && <p className="mt-1 text-xs text-slate-500">IP address: {item.ipAddress}</p>}
                <p className="mt-1 text-xs text-slate-500">Signed in: {formatDate(item.createdAt)}</p>
                <p className="mt-1 text-xs text-slate-500">Last active: {formatDate(item.lastSeenAt)}</p>
                <p className="mt-1 text-xs text-slate-500">Expires: {formatDate(item.expiresAt)}</p>
              </div>
              {!item.isCurrent && (
                <form action={revokeOtherSessionAction}>
                  <input type="hidden" name="sessionId" value={item.id} />
                  <button type="submit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Sign out</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {sessions.length === 0 && <p className="mt-5 text-sm text-slate-500">No active sessions were found.</p>}
      </section>
      <p className="mt-5 text-xs leading-5 text-slate-500">Padda records session metadata to support account security. Password changes, multi-factor authentication and security alerts are not yet available in this build.</p>
    </main>
  );
}
