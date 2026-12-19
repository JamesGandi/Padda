"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ExperienceMode } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { isExperienceMode, updateUserExperienceMode } from "@/modules/preferences/user-preferences";

export async function updateExperienceModeAction(formData: FormData): Promise<void> {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  const value = String(formData.get("experienceMode") ?? "");
  if (!isExperienceMode(value)) redirect("/account/preferences?error=mode");

  await updateUserExperienceMode(session.userId, value as ExperienceMode);
  revalidatePath("/account/preferences");
  revalidatePath("/workspace");
  redirect("/account/preferences?saved=1");
}
