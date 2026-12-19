"use server";

import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { selectActiveOrganization } from "@/lib/tenant";
import { acceptOrganizationInvitation, InvitationError } from "@/modules/organizations/invitations";

export async function acceptInvitationAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "").trim();
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding?error=sign-in-required");
  try {
    const accepted = await acceptOrganizationInvitation(session.userId, token);
    await selectActiveOrganization(accepted.organizationId);
  } catch (error) {
    if (error instanceof InvitationError) redirect("/invitations/accept?error=invalid");
    throw error;
  }
  redirect("/workspace");
}
