"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { InvitationError, revokeOrganizationInvitation } from "@/modules/organizations/invitations";

export async function revokeInvitationAction(formData: FormData): Promise<void> {
  const invitationId = String(formData.get("invitationId") ?? "").trim();
  if (!invitationId) redirect("/workspace/settings/members?error=invitation-fields");

  try {
    const tenant = await requireTenantContext();
    await revokeOrganizationInvitation(tenant, invitationId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) {
      redirect("/workspace/settings/members?error=forbidden");
    }
    if (error instanceof InvitationError) {
      redirect("/workspace/settings/members?error=invitation-policy");
    }
    throw error;
  }

  revalidatePath("/workspace/settings/members");
  redirect("/workspace/settings/members?updated=invitation");
}
