import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listOrganizationMembers, listPendingOrganizationInvitations } from "@/modules/organizations/members";
import { PERMISSIONS } from "@/lib/permissions";
import { setMembershipStatusAction } from "./actions";
import { revokeInvitationAction } from "./invitation-actions";
import { removeMemberAction } from "./removal-actions";
import { InvitationForm } from "./invitation-form";
import { listOrganizationRoles } from "@/modules/organizations/roles";

function dateLabel(value: Date | null) {
  return value
    ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(value)
    : "—";
}

export default async function MembersPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  let members;
  let invitations;
  let inviteRoles: Awaited<ReturnType<typeof listOrganizationRoles>> = [];
  try {
    [members, invitations] = await Promise.all([
      listOrganizationMembers(tenant),
      listPendingOrganizationInvitations(tenant),
    ]);
    if (tenant.permissions.has(PERMISSIONS.membersManage)) inviteRoles = await listOrganizationRoles(tenant);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) {
      return (
        <main className="mx-auto max-w-5xl px-5 py-10">
          <Link href="/workspace" className="text-sm font-medium text-emerald-800">← Back to workspace</Link>
          <h1 className="mt-4 text-2xl font-bold">People and access</h1>
          <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role does not have permission to view organization members.</p>
        </main>
      );
    }
    throw error;
  }

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">People and access</h1>
        <p className="mt-1 text-sm text-slate-500">Organization memberships and assigned roles. Only records in this active organization are shown.</p>
        <div className="mt-3 flex flex-wrap gap-4"><Link href="/workspace/settings/roles" className="inline-flex text-sm font-semibold text-emerald-800 hover:text-emerald-900">Review roles and permissions →</Link>{tenant.permissions.has(PERMISSIONS.auditRead) && <Link href="/workspace/settings/audit" className="inline-flex text-sm font-semibold text-emerald-800 hover:text-emerald-900">View audit history →</Link>}</div>
      </header>
      <section className="mb-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm text-slate-500">Total memberships</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{members.length}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm text-slate-500">Active</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{members.filter((member) => member.status === "ACTIVE").length}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm text-slate-500">Invited or suspended</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{members.filter((member) => member.status !== "ACTIVE").length}</p>
        </article>
      </section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold">Members</h2>
          <p className="mt-1 text-xs text-slate-500">Showing up to 200 memberships.</p>
        </div>
        {members.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No memberships were found.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {members.map((member) => (
              <article key={member.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{member.user.name?.trim() || "Unnamed member"}</p>
                  <p className="mt-0.5 truncate text-sm text-slate-500">{member.user.email}</p>
                  <p className="mt-1 text-xs text-slate-400">Joined: {dateLabel(member.joinedAt)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {member.roles.map(({ role }) => (
                    <span key={role.id} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{role.name}</span>
                  ))}
                  <span className={member.status === "ACTIVE" ? "rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800" : "rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800"}>{member.status.toLowerCase()}</span>
                  {tenant.permissions.has(PERMISSIONS.membersManage) && member.user.id !== session.user.id && (
                    <form action={removeMemberAction}>
                      <input type="hidden" name="membershipId" value={member.id} />
                      <button type="submit" className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50">Remove</button>
                    </form>
                  )}
                  {tenant.permissions.has(PERMISSIONS.membersManage) && (member.status === "ACTIVE" || member.status === "SUSPENDED") && (
                    <form action={setMembershipStatusAction}>
                      <input type="hidden" name="membershipId" value={member.id} />
                      <input type="hidden" name="status" value={member.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE"} />
                      <button type="submit" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                        {member.status === "ACTIVE" ? "Suspend" : "Reactivate"}
                      </button>
                    </form>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      {tenant.permissions.has(PERMISSIONS.membersManage) && (
        <section className="mt-8 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Invite a team member</h2>
          <p className="mt-1 mb-4 text-sm text-slate-500">Create a secure, seven-day invitation and share its link. The invitation token is shown only once; email delivery will be connected separately.</p>
          {inviteRoles.some(({ isSystem }) => !isSystem) ? <InvitationForm roles={inviteRoles.filter(({ isSystem }) => !isSystem).map(({ id, name, isSystem }) => ({ id, name, isSystem }))} /> : <p className="text-sm text-slate-500">Create a custom role before inviting team members. System roles cannot be assigned through invitations.</p>}
        </section>
      )}
      <section className="mt-8 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold">Pending invitations</h2>
          <p className="mt-1 text-xs text-slate-500">Unaccepted invitations that have not expired or been revoked.</p>
        </div>
        {invitations.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">There are no pending invitations.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {invitations.map((invitation) => (
              <article key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <p className="font-medium text-slate-900">{invitation.email}</p>
                  <p className="mt-1 text-xs text-slate-500">Role: {invitation.role.name} · Expires: {dateLabel(invitation.expiresAt)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">Pending</span>
                  {tenant.permissions.has(PERMISSIONS.membersManage) && (
                    <form action={revokeInvitationAction}>
                      <input type="hidden" name="invitationId" value={invitation.id} />
                      <button type="submit" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Revoke</button>
                    </form>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <p className="mt-4 text-xs leading-5 text-slate-500">Invitation tokens are stored as hashes and are single-use. Share links only with the intended recipient; email delivery is not yet connected.</p>
    </main>
  );
}
