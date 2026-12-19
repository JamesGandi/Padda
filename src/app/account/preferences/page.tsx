import Link from "next/link";
import { redirect } from "next/navigation";
import { ExperienceMode } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { getUserExperiencePreferences } from "@/modules/preferences/user-preferences";
import { updateExperienceModeAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string; saved?: string }> };

const modes = [
  {
    value: ExperienceMode.ADAPTIVE,
    title: "Adaptive",
    description: "Padda adjusts navigation density and presentation to the task, device and available context. You remain in control of the selected mode.",
  },
  {
    value: ExperienceMode.CLASSIC,
    title: "Classic",
    description: "A predictable, traditional ERP layout with stable navigation, familiar tables and consistent page structures.",
  },
  {
    value: ExperienceMode.CUSTOM,
    title: "Custom",
    description: "A reserved mode for personal layouts and controls. Detailed customization options will be introduced as the interface foundation matures.",
  },
];

export default async function AccountPreferencesPage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  const [preferences, params] = await Promise.all([
    getUserExperiencePreferences(session.userId),
    searchParams,
  ]);

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← Padda workspace</Link>
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-emerald-700">Personal settings</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Experience preferences</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Choose how Padda presents your work. This preference belongs to your Padda identity and is not controlled by an organization administrator.</p>
      </header>

      {params.saved === "1" && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Your experience preference has been saved.</p>}
      {params.error === "mode" && <p role="alert" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">Choose one of the available experience modes.</p>}

      <form action={updateExperienceModeAction} className="space-y-4">
        {modes.map((mode) => (
          <label key={mode.value} className="flex cursor-pointer gap-4 rounded-xl border border-slate-200 bg-white p-5 transition hover:border-emerald-700">
            <input
              type="radio"
              name="experienceMode"
              value={mode.value}
              defaultChecked={preferences.experienceMode === mode.value}
              className="mt-1 h-4 w-4 accent-emerald-800"
            />
            <span>
              <span className="block font-semibold text-slate-900">{mode.title}</span>
              <span className="mt-1 block text-sm leading-6 text-slate-500">{mode.description}</span>
            </span>
          </label>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <p className="text-xs text-slate-500">Current setting: {preferences.experienceMode.replace("_", " ")}</p>
          <button type="submit" className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">Save preference</button>
        </div>
      </form>
    </main>
  );
}
