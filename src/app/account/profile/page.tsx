import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { getUserProfile } from "@/modules/preferences/user-profile";
import { updateUserProfileAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; saved?: string }> };

export default async function AccountProfilePage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  const [profile, params] = await Promise.all([
    getUserProfile(session.userId),
    searchParams,
  ]);
  if (!profile) redirect("/onboarding");

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← Padda workspace</Link>
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-emerald-700">Padda ID</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Your profile</h1>
        <p className="mt-2 text-sm text-slate-500">Your profile belongs to your Padda identity and is separate from any organization membership.</p>
      </header>

      {params.saved === "1" && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Profile updated.</p>}
      {params.error === "name" && <p role="alert" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">Enter a name between 2 and 120 characters.</p>}

      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <form action={updateUserProfileAction} className="space-y-5">
          <label className="block text-sm font-medium text-slate-700">Display name
            <input name="name" required minLength={2} maxLength={120} defaultValue={profile.name ?? ""} placeholder="Your name" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
          </label>
          <div>
            <p className="text-sm font-medium text-slate-700">Account email</p>
            <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600">{profile.email}</p>
            <p className="mt-1 text-xs text-slate-500">Email changes will require a verified identity flow; they cannot be changed from this profile form.</p>
          </div>
          <button type="submit" className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">Save profile</button>
        </form>
      </section>
    </main>
  );
}
