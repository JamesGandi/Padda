"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { MembershipAdministrationError, setOrganizationMembershipStatus } from "@/modules/organizations/membership-administration";

export async function setMembershipStatusAction(formData: FormData): Promise<void> {
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  const status = String(formData.get("status") ?? "");

  if (!membershipId || (status !== "ACTIVE" && status !== "SUSPENDED")) {
    redirect("/workspace/settings/members?error=membership-fields");
  }

  try {
    const tenant = await requireTenantContext();
    await setOrganizationMembershipStatus(tenant, {
      membershipId,
      status,
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) {
      redirect("/workspace/settings/members?error=forbidden");
    }
    if (error instanceof MembershipAdministrationError) {
      redirect("/workspace/settings/members?error=membership-policy");
    }
    throw error;
  }

  revalidatePath("/workspace/settings/members");
  redirect("/workspace/settings/members?updated=membership");
}
