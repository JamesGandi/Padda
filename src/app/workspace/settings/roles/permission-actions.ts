"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { RolePermissionAdministrationError, replaceOrganizationRolePermissions } from "@/modules/organizations/role-permission-administration";

export async function replaceRolePermissionsAction(formData: FormData): Promise<void> {
  const roleId = String(formData.get("roleId") ?? "").trim();
  const permissionKeys = formData.getAll("permissionKeys").map((value) => String(value).trim()).filter(Boolean);
  if (!roleId) redirect("/workspace/settings/roles?error=role");
  try {
    const tenant = await requireTenantContext();
    await replaceOrganizationRolePermissions(tenant, { roleId, permissionKeys });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/settings/roles?error=forbidden");
    if (error instanceof RolePermissionAdministrationError) redirect("/workspace/settings/roles?error=permission-policy");
    throw error;
  }
  revalidatePath("/workspace/settings/roles");
  revalidatePath("/workspace/settings/members");
  redirect("/workspace/settings/roles?updated=role-permissions");
}