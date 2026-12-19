import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listMyPendingApprovals } from "@/modules/approvals/approval-service";
import { decideApprovalAction } from "./actions";

function dateLabel(value: Date) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(value);
}

type Props = { searchParams: Promise<{ error?: string; updated?: string }> };

export default async function ApprovalsPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canDecide = hasPermission(tenant, PERMISSIONS.approvalsDecide);
  const pending = canDecide ? await listMyPendingApprovals(tenant) : [];

  return <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
    <header className="mb-8 border-b border-slate-200 pb-6">
      <Link href="/workspace" className="text-sm font-medium text-emerald-800">← Business workspace</Link>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Approvals</h1>
      <p className="mt-1 text-sm text-slate-500">Requests awaiting your decision in {tenant.organizationName}.</p>
    </header>
    {params.updated && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Your decision has been recorded.</p>}
    {params.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{params.error === "forbidden" ? "You are not assigned to that approval step." : "That approval request is no longer available."}</p>}
    {!canDecide ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your role does not permit approval decisions.</p> :
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold">Your approval queue</h2><p className="mt-1 text-xs text-slate-500">{pending.length} pending request{pending.length === 1 ? "" : "s"}</p></div>
        {pending.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">Nothing is waiting for your approval.</p> : <div className="divide-y divide-slate-100">
          {pending.map((request) => {
            const step = request.workflow.steps.find((item) => item.stepOrder === request.currentStepOrder);
            return <article key={request.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="font-semibold text-slate-900">{request.title}</h3><p className="mt-1 text-xs text-slate-500">{request.subjectType} · {request.subjectId} · Submitted {dateLabel(request.submittedAt)}</p><p className="mt-2 text-sm text-slate-600">Step {request.currentStepOrder} of {request.workflow.steps.length}: {step?.name ?? "Review"}</p></div>
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">Pending</span>
              </div>
              <form action={decideApprovalAction} className="mt-4 grid gap-3">
                <input type="hidden" name="requestId" value={request.id}/>
                <textarea name="comment" rows={2} maxLength={2000} placeholder="Optional decision comment" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"/>
                <div className="flex flex-wrap gap-2">
                  <button name="decision" value="APPROVE" type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Approve step</button>
                  <button name="decision" value="REJECT" type="submit" className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Reject request</button>
                </div>
              </form>
            </article>;
          })}
        </div>}
      </section>}
  </main>;
}
