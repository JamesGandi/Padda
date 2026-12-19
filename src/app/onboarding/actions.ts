"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createOrganizationForCurrentUser } from "@/modules/organizations/current-user";

export async function createOrganizationAction(formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const currency = String(formData.get("currency") ?? "NGN").trim().toUpperCase();
  const timezone = String(formData.get("timezone") ?? "Africa/Lagos").trim();

  if (name.length < 2 || name.length > 120) redirect("/onboarding?error=name");
  if (slug.length < 2 || slug.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    redirect("/onboarding?error=slug");
  }
  if (!/^[A-Z]{3}$/.test(currency)) redirect("/onboarding?error=currency");
  if (timezone.length < 1 || timezone.length > 80) redirect("/onboarding?error=timezone");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    redirect("/onboarding?error=timezone");
  }

  try {
    await createOrganizationForCurrentUser({ name, slug, currency, timezone });
  } catch (error) {
    if (error instanceof Error && error.name === "OrganizationSlugUnavailableError") {
      redirect("/onboarding?error=taken");
    }
    throw error;
  }

  revalidatePath("/");
  redirect("/workspace");
}
