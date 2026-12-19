"use server";

import { requireTenantContext } from "@/lib/tenant";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { createOrganizationInvitation, InvitationError } from "@/modules/organizations/invitations";

export async function createInvitationAction(input: { email: string; roleId: string }): Promise<{ url?: string; error?: string }> {
  try {
    const tenant = await requireTenantContext();
    const created = await createOrganizationInvitation(tenant, { email: input.email, roleId: input.roleId });
    return { url: `/invitations/accept?token=${encodeURIComponent(created.token)}` };
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) return { error: "You do not have permission to invite members." };
    if (error instanceof InvitationError) return { error: error.message };
    throw error;
  }
}
