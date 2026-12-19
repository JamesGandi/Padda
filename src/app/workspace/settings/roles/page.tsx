import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { listOrganizationRoles } from "@/modules/organizations/roles";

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
  try {
    roles = await listOrganizationRoles(tenant);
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
          </section>
        ))}
        {roles.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No roles have been configured.</p>}
      </div>
      <p className="mt-5 text-xs leading-5 text-slate-500">Role editing and permission assignment are intentionally not exposed yet. Those operations need safeguards against removing the final organization owner and locking out administrators.</p>
    </main>
  );
}
