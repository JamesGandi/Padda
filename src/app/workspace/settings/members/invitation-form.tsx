"use client";

import { useState } from "react";
import { createInvitationAction } from "./issue-invitation-action";

type RoleOption = { id: string; name: string; isSystem: boolean };

export function InvitationForm({ roles }: { roles: RoleOption[] }) {
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const [result, setResult] = useState<{ url?: string; error?: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const response = await createInvitationAction({ email, roleId });
      setResult(response);
      if (response.url) setEmail("");
    } catch {
      setResult({ error: "The invitation could not be created. Please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="block text-sm font-medium text-slate-700">Email address<input type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="colleague@company.com" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" /></label>
        <label className="block text-sm font-medium text-slate-700">Organization role<select required value={roleId} onChange={(event) => setRoleId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">{roles.map((role) => <option key={role.id} value={role.id}>{role.name}{role.isSystem ? " (system)" : ""}</option>)}</select></label>
        <button type="submit" disabled={pending || !roleId} className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{pending ? "Creating…" : "Create invitation"}</button>
      </form>
      {result?.error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{result.error}</p>}
      {result?.url && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4"><p className="text-sm font-semibold text-emerald-900">Invitation created</p><p className="mt-1 text-xs text-emerald-800">Share this one-time link with the invited person. It expires in seven days. Email delivery is not connected yet.</p><div className="mt-3 flex flex-wrap items-center gap-2"><input readOnly value={result.url} className="min-w-0 flex-1 rounded-md border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-700" /><button type="button" onClick={() => navigator.clipboard.writeText(result.url!)} className="rounded-md border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-900">Copy link</button></div></div>}
    </div>
  );
}
