import Link from "next/link";
import { getCurrentSession } from "@/lib/session";
import { acceptInvitationAction } from "./actions";

type Props = { searchParams: Promise<{ token?: string; error?: string }> };

export default async function AcceptInvitationPage({ searchParams }: Props) {
  const params = await searchParams;
  const token = params.token?.trim() ?? "";
  const session = await getCurrentSession();
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-12">
      <Link href="/" className="mb-8 text-sm font-medium text-emerald-800">← Padda</Link>
      <section className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Organization invitation</p>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">Join an organization</h1>
        {params.error === "invalid" && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">This invitation is invalid, expired, revoked, or has already been used.</p>}
        {!token ? <p className="mt-4 text-sm text-slate-600">The invitation link is missing its secure token. Ask the organization administrator for a new invitation.</p> : !session ? <><p className="mt-4 text-sm leading-6 text-slate-600">Sign in with the verified email address that received this invitation. You can then reopen this link to accept it. Account sign-in is not yet connected in this development preview.</p><Link href="/onboarding" className="mt-5 inline-flex rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white">Continue to Padda</Link></> : <><p className="mt-4 text-sm leading-6 text-slate-600">You are signed in as <strong>{session.user.email}</strong>. Accepting this invitation will add your account to the organization with the role selected by its administrator.</p><form action={acceptInvitationAction} className="mt-6"><input type="hidden" name="token" value={token} /><button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white">Accept invitation</button></form></>}
      </section>
    </main>
  );
}
