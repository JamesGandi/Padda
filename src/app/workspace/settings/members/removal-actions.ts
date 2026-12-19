"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { MemberRemovalError, removeOrganizationMember } from "@/modules/organizations/member-removal";

export async function removeMemberAction(formData: FormData): Promise<void> {
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  if (!membershipId) redirect("/workspace/settings/members?error=membership");
  try {
    const tenant = await requireTenantContext();
    await removeOrganizationMember(tenant, { membershipId });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/settings/members?error=forbidden");
    if (error instanceof MemberRemovalError) redirect("/workspace/settings/members?error=removal-policy");
    throw error;
  }
  revalidatePath("/workspace/settings/members");
  redirect("/workspace/settings/members?updated=member-removed");
}