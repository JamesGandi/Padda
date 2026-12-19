import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { listMyOrganizations } from "@/modules/organizations/current-user";
import { createOrganizationAction } from "./actions";

type Props = { searchParams: Promise<{ error?: string }> };

const errorMessages: Record<string, string> = {
  name: "Enter an organization name between 2 and 120 characters.",
  slug: "Use 2–48 letters, numbers or hyphens for the workspace address.",
  currency: "Enter a valid three-letter currency code.",
  timezone: "Enter a valid timezone.",
  taken: "That workspace address is already in use. Choose another.",
};

export default async function OnboardingPage({ searchParams }: Props) {
  const session = await getCurrentSession();
  if (!session) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
        <Link href="/" className="mb-8 text-sm font-medium text-emerald-800">← NexusERP</Link>
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Workspace setup</p>
          <h1 className="mt-3 text-2xl font-bold tracking-tight">Create your business workspace</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">You’ll need a verified NexusERP account before creating or joining a company workspace. Sign-in and account verification are not yet connected in this preview.</p>
          <Link href="/" className="mt-6 inline-flex rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white">Back to overview</Link>
        </div>
      </main>
    );
  }

  const organizations = await listMyOrganizations();
  const params = await searchParams;
  const error = params.error ? errorMessages[params.error] : undefined;

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-12">
      <Link href="/" className="text-sm font-medium text-emerald-800">← NexusERP overview</Link>
      <div className="mt-8 max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">Workspace setup</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">Your business workspace</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">A workspace keeps your company’s users, permissions and operational records isolated from every other organization.</p>
      </div>

      {organizations.length > 0 && (
        <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-semibold">Your organizations</h2>
          <ul className="mt-4 divide-y divide-slate-100">
            {organizations.map(({ organization }) => (
              <li key={organization.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="font-medium">{organization.name}</span>
                <span className="text-slate-500">{organization.slug}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8 max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold">Create an organization</h2>
        <p className="mt-1 text-sm text-slate-500">You’ll become its owner and receive the initial administrative permissions.</p>
        {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <form action={createOrganizationAction} className="mt-6 space-y-4">
          <label className="block text-sm font-medium text-slate-700">Organization name
            <input required minLength={2} maxLength={120} name="name" placeholder="Acme Limited" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
          </label>
          <label className="block text-sm font-medium text-slate-700">Workspace address
            <div className="mt-1.5 flex overflow-hidden rounded-lg border border-slate-300 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-100">
              <span className="bg-slate-50 px-3 py-2.5 text-sm text-slate-500">/</span>
              <input required minLength={2} maxLength={48} pattern="[A-Za-z0-9-]+" name="slug" placeholder="acme-limited" className="min-w-0 flex-1 px-3 py-2.5 outline-none" />
            </div>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">Base currency
              <select name="currency" defaultValue="NGN" className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
                <option value="NGN">NGN — Nigerian naira</option>
                <option value="USD">USD — US dollar</option>
                <option value="GBP">GBP — Pound sterling</option>
                <option value="EUR">EUR — Euro</option>
                <option value="GHS">GHS — Ghanaian cedi</option>
                <option value="KES">KES — Kenyan shilling</option>
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">Timezone
              <select name="timezone" defaultValue="Africa/Lagos" className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
                <option value="Africa/Lagos">Africa/Lagos</option>
                <option value="Africa/Accra">Africa/Accra</option>
                <option value="Africa/Nairobi">Africa/Nairobi</option>
                <option value="Europe/London">Europe/London</option>
                <option value="America/New_York">America/New_York</option>
                <option value="UTC">UTC</option>
              </select>
            </label>
          </div>
          <button type="submit" className="w-full rounded-lg bg-emerald-800 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900">Create workspace</button>
        </form>
      </section>
    </main>
  );
}
