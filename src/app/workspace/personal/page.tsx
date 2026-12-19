import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { getOrCreatePersonalWorkspace } from "@/modules/workspaces/personal-workspace";

export default async function PersonalWorkspacePage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");
  const workspace = await getOrCreatePersonalWorkspace(session.userId);

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <Link href="/" className="text-sm font-medium text-emerald-800">Padda</Link>
          <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-emerald-700">Personal space</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">{workspace.name}</h1>
          <p className="mt-1 text-sm text-slate-500">Private to your Padda identity · not shared with an organization.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/account/profile" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700">My profile</Link>
          <Link href="/account/preferences" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700">Experience</Link>
          <Link href="/workspace" className="rounded-lg bg-emerald-800 px-3 py-2 text-sm font-semibold text-white">Organization workspace →</Link>
        </div>
      </header>
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-7">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Your personal foundation</p>
        <h2 className="mt-3 text-xl font-semibold text-slate-900">Your Padda identity has its own space.</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Personal settings and future personal files, tasks and tools will live separately from company records. Joining or leaving an organization will not transfer ownership of this workspace.</p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <article className="rounded-xl bg-slate-50 p-4"><p className="font-medium text-slate-800">Identity and profile</p><p className="mt-1 text-sm text-slate-500">Manage your Padda ID and personal experience.</p><Link href="/account/profile" className="mt-3 inline-flex text-sm font-semibold text-emerald-800">Open profile →</Link></article>
          <article className="rounded-xl bg-slate-50 p-4"><p className="font-medium text-slate-800">Organization workspaces</p><p className="mt-1 text-sm text-slate-500">Company access remains separately permissioned.</p><Link href="/workspace" className="mt-3 inline-flex text-sm font-semibold text-emerald-800">Open organization →</Link></article>
        </div>
      </section>
      <p className="mt-6 text-xs text-slate-400">Personal workspace ID: {workspace.id}</p>
    </main>
  );
}