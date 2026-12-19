"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { RoleAdministrationError, replaceOrganizationMemberRoles } from "@/modules/organizations/role-administration";

export async function replaceMemberRolesAction(formData: FormData): Promise<void> {
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  const roleIds = formData.getAll("roleIds").map((value) => String(value).trim()).filter(Boolean);

  if (!membershipId) redirect("/workspace/settings/roles?error=membership");
  try {
    const tenant = await requireTenantContext();
    await replaceOrganizationMemberRoles(tenant, { membershipId, roleIds });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/settings/roles?error=forbidden");
    if (error instanceof RoleAdministrationError) redirect("/workspace/settings/roles?error=role-policy");
    throw error;
  }
  revalidatePath("/workspace/settings/roles");
  revalidatePath("/workspace/settings/members");
  redirect("/workspace/settings/roles?updated=member-roles");
}
