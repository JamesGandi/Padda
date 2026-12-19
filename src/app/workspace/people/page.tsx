import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { createEmployeeAction, updateEmployeeStatusAction } from "./actions";
import { listEmployees } from "@/modules/people/employees";

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string }> };

export default async function PeoplePage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.employeesRead);
  const canManage = hasPermission(tenant, PERMISSIONS.employeesManage);
  const employees = canRead ? await listEmployees(tenant) : [];
  const active = employees.filter(x => x.status === "ACTIVE").length;
  const onLeave = employees.filter(x => x.status === "ON_LEAVE").length;
  const terminated = employees.filter(x => x.status === "TERMINATED").length;
  const errors: Record<string,string> = { forbidden: "Your role does not allow that operation.", duplicate: "Employee number or linked Padda identity is already in use.", invalid: "Check the employee details and try again.", status: "The employee status could not be changed." };
  return <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
    <header className="mb-8 border-b border-slate-200 pb-6"><Link href="/workspace" className="text-sm font-medium text-emerald-800">← {tenant.organizationName}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">People</h1><p className="mt-1 text-sm text-slate-500">Employee records are separate from Padda sign-in identities and organization memberships.</p></header>
    {params.error && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{errors[params.error] ?? "Something went wrong."}</p>}
    {params.created && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Employee record created.</p>}
    {params.updated && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Employment status updated.</p>}
    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view employee records.</p> : <>
      <section className="mb-8 grid gap-3 sm:grid-cols-3"><article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Active employees</p><p className="mt-2 text-3xl font-semibold tabular-nums">{active}</p></article><article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">On leave</p><p className="mt-2 text-3xl font-semibold tabular-nums">{onLeave}</p></article><article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Former employees</p><p className="mt-2 text-3xl font-semibold tabular-nums">{terminated}</p></article></section>
      {canManage && <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5"><h2 className="mb-4 text-lg font-semibold">Add employee</h2><form action={createEmployeeAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">Employee number<input name="employeeNumber" required maxLength={64} placeholder="EMP-0001" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">First name<input name="firstName" required maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Last name<input name="lastName" required maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Work email<input name="workEmail" type="email" maxLength={254} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Phone<input name="phone" maxLength={40} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Job title<input name="jobTitle" required maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Department<input name="department" maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Employment type<select name="employmentType" defaultValue="FULL_TIME" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"><option value="FULL_TIME">Full time</option><option value="PART_TIME">Part time</option><option value="CONTRACT">Contract</option><option value="TEMPORARY">Temporary</option><option value="INTERN">Intern</option></select></label>
        <label className="text-sm font-medium text-slate-700">Start date<input name="startDate" type="date" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <label className="text-sm font-medium text-slate-700">Linked Padda user ID (optional)<input name="userId" maxLength={128} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>
        <div className="flex items-end"><button className="w-full rounded-lg bg-emerald-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">Create employee</button></div>
      </form></section>}
      <section><h2 className="mb-3 text-lg font-semibold">Employee directory</h2>{employees.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No employee records have been added.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Employee</th><th className="px-4 py-3">Role / department</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Employment</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Manage</th></tr></thead><tbody className="divide-y divide-slate-100">{employees.map(employee => <tr key={employee.id}><td className="px-4 py-3"><p className="font-semibold">{employee.firstName} {employee.lastName}</p><p className="text-xs text-slate-500">{employee.employeeNumber}</p></td><td className="px-4 py-3">{employee.jobTitle}<p className="text-xs text-slate-500">{employee.department ?? "No department"}</p></td><td className="px-4 py-3">{employee.workEmail ?? "—"}<p className="text-xs text-slate-500">{employee.phone ?? "—"}</p></td><td className="px-4 py-3">{employee.employmentType.replaceAll("_"," ")}<p className="text-xs text-slate-500">Since {employee.startDate.toLocaleDateString("en-NG")}</p>{employee.user && <p className="text-xs text-emerald-700">Padda ID linked · {employee.user.email}</p>}</td><td className="px-4 py-3">{employee.status.replaceAll("_"," ")}</td><td className="px-4 py-3">{canManage && employee.status !== "TERMINATED" ? <form action={updateEmployeeStatusAction} className="flex items-center gap-2"><input type="hidden" name="employeeId" value={employee.id}/><select name="status" defaultValue={employee.status} className="rounded border border-slate-300 px-2 py-1 text-xs"><option value="ACTIVE">Active</option><option value="ON_LEAVE">On leave</option><option value="TERMINATED">Terminate</option></select><button className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold">Save</button></form> : "—"}</td></tr>)}</tbody></table></div>}</section>
    </>}
  </main>;
}
