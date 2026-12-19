import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listOrganizationRoles } from "@/modules/organizations/roles";
import { listOrganizationMembers } from "@/modules/organizations/members";
import { PERMISSIONS } from "@/lib/permissions";
import { replaceMemberRolesAction } from "./actions";
import { replaceRolePermissionsAction } from "./permission-actions";
import { PERMISSION_DEFINITIONS } from "@/lib/permissions";

export default async function RolesPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }

  let roles;
  let members: Awaited<ReturnType<typeof listOrganizationMembers>> = [];
  try {
    roles = await listOrganizationRoles(tenant);
    if (tenant.permissions.has(PERMISSIONS.rolesManage)) {
      members = await listOrganizationMembers(tenant);
    }
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) {
      return (
        <main className="mx-auto max-w-5xl px-5 py-10">
          <Link href="/workspace/settings/members" className="text-sm font-medium text-emerald-800">← People and access</Link>
          <h1 className="mt-4 text-2xl font-bold">Roles and permissions</h1>
          <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role does not have permission to view organization roles.</p>
        </main>
      );
    }
    throw error;
  }

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <Link href="/workspace/settings/members" className="text-sm font-medium text-emerald-800">← People and access</Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">Roles and permissions</h1>
        <p className="mt-1 text-sm text-slate-500">Review the access granted by each role in {tenant.organizationName}. Role data is restricted to this organization.</p>
      </header>
      <div className="space-y-4">
        {roles.map((role) => (
          <section key={role.id} className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-slate-900">{role.name}</h2>
                  {role.isSystem && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">System role</span>}
                </div>
                <p className="mt-1 text-sm text-slate-500">{role.description || "No description provided."}</p>
              </div>
              <div className="text-right text-xs text-slate-500">
                <p>{role._count.memberships} active members</p>
                <p>{role._count.invitations} pending invitations</p>
              </div>
            </div>
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Granted permissions ({role.permissions.length})</p>
              {role.permissions.length ? (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {role.permissions.map(({ permission }) => (
                    <li key={permission.key} className="rounded-lg bg-slate-50 px-3 py-2">
                      <p className="text-sm font-medium text-slate-800">{permission.key}</p>
                      {permission.description && <p className="mt-0.5 text-xs text-slate-500">{permission.description}</p>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">This role has no permissions assigned.</p>}
            </div>
            {tenant.permissions.has(PERMISSIONS.rolesManage) && !role.isSystem && (
              <form action={replaceRolePermissionsAction} className="mt-4 border-t border-slate-100 pt-4">
                <input type="hidden" name="roleId" value={role.id} />
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Edit role permissions</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {PERMISSION_DEFINITIONS.map((permission) => (
                    <label key={permission.key} className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2">
                      <input type="checkbox" name="permissionKeys" value={permission.key} defaultChecked={role.permissions.some(({ permission: current }) => current.key === permission.key)} className="mt-1" />
                      <span><span className="block text-sm font-medium text-slate-800">{permission.key}</span><span className="block text-xs text-slate-500">{permission.description}</span></span>
                    </label>
                  ))}
                </div>
                <button type="submit" className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Save permissions</button>
              </form>
            )}
          </section>
        ))}
        {roles.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No roles have been configured.</p>}
      </div>
      {tenant.permissions.has(PERMISSIONS.rolesManage) && (
        <section className="mt-8 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">Manage member roles</h2>
          <p className="mt-1 text-sm text-slate-500">Replace assigned roles. System roles cannot be newly assigned, and safeguards protect the final Owner and your own administrative access.</p>
          {members.filter((member) => member.status !== "INVITED").map((member) => (
            <form key={member.id} action={replaceMemberRolesAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4">
              <input type="hidden" name="membershipId" value={member.id} />
              <div className="min-w-48 flex-1">
                <p className="text-sm font-medium text-slate-800">{member.user.name?.trim() || member.user.email}</p>
                <p className="text-xs text-slate-500">{member.user.email} · {member.status.toLowerCase()}</p>
                <label htmlFor={"roles-" + member.id} className="mt-2 block text-xs font-medium text-slate-600">Assigned roles</label>
                <select id={"roles-" + member.id} name="roleIds" multiple defaultValue={member.roles.map(({ role }) => role.id)} className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm">
                  {roles.filter((role) => !role.isSystem || member.roles.some(({ role: current }) => current.id === role.id)).map((role) => (
                    <option key={role.id} value={role.id}>{role.name}{role.isSystem ? " (system)" : ""}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Save roles</button>
            </form>
          ))}
          {members.length === 0 && <p className="mt-3 text-sm text-slate-500">No members are available to manage.</p>}
        </section>
      )}
      <p className="mt-5 text-xs leading-5 text-slate-500">Custom-role permission grants can be edited by administrators. System roles remain immutable; grant changes are tenant-scoped, audited and protected against self-lockout.</p>
    </main>
  );
}
