"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { selectActiveOrganization, UnauthorizedTenantContextError } from "@/lib/tenant";

export async function switchOrganizationAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get("organizationId") ?? "").trim();
  if (!organizationId) redirect("/workspace?error=organization");

  try {
    await selectActiveOrganization(organizationId);
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/workspace?error=organization");
    throw error;
  }

  revalidatePath("/workspace");
  revalidatePath("/workspace/inventory");
  redirect("/workspace");
}
