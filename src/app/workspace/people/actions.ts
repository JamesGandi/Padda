"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createEmployee, updateEmployeeProfile, updateEmployeeStatus } from "@/modules/people/employees";

export async function createEmployeeAction(formData: FormData): Promise<void> {
  try {
    await createEmployee(await requireTenantContext(), {
      employeeNumber: String(formData.get("employeeNumber") ?? ""), firstName: String(formData.get("firstName") ?? ""),
      lastName: String(formData.get("lastName") ?? ""), workEmail: String(formData.get("workEmail") ?? ""),
      phone: String(formData.get("phone") ?? ""), jobTitle: String(formData.get("jobTitle") ?? ""),
      department: String(formData.get("department") ?? ""), employmentType: String(formData.get("employmentType") ?? "FULL_TIME"),
      startDate: String(formData.get("startDate") ?? ""), userId: String(formData.get("userId") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/people?error=forbidden");
    if (error instanceof Error && /already in use/i.test(error.message)) redirect("/workspace/people?error=duplicate");
    if (error instanceof Error && /required|invalid|too long|identity/i.test(error.message)) redirect("/workspace/people?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/people");
  redirect("/workspace/people?created=1");
}


export async function updateEmployeeProfileAction(formData: FormData): Promise<void> {
  try {
    await updateEmployeeProfile(await requireTenantContext(), String(formData.get("employeeId") ?? ""), {
      firstName: String(formData.get("firstName") ?? ""), lastName: String(formData.get("lastName") ?? ""),
      workEmail: String(formData.get("workEmail") ?? ""), phone: String(formData.get("phone") ?? ""),
      jobTitle: String(formData.get("jobTitle") ?? ""), department: String(formData.get("department") ?? ""),
      employmentType: String(formData.get("employmentType") ?? ""), startDate: String(formData.get("startDate") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/people?error=forbidden");
    if (error instanceof Error && /employee|terminated/i.test(error.message)) redirect("/workspace/people?error=profile");
    if (error instanceof Error && /required|invalid|too long/i.test(error.message)) redirect("/workspace/people?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/people");
  redirect("/workspace/people?updated=1");
}

export async function updateEmployeeStatusAction(formData: FormData): Promise<void> {
  const status = String(formData.get("status") ?? "");
  if (!["ACTIVE", "ON_LEAVE", "TERMINATED"].includes(status)) redirect("/workspace/people?error=invalid");
  try {
    await updateEmployeeStatus(await requireTenantContext(), String(formData.get("employeeId") ?? ""), status as "ACTIVE" | "ON_LEAVE" | "TERMINATED");
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/people?error=forbidden");
    if (error instanceof Error && /employee|terminated/i.test(error.message)) redirect("/workspace/people?error=status");
    throw error;
  }
  revalidatePath("/workspace/people");
  redirect("/workspace/people?updated=1");
}
