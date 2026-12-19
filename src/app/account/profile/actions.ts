"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { updateUserProfile } from "@/modules/preferences/user-profile";

export async function updateUserProfileAction(formData: FormData): Promise<void> {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");

  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 120) redirect("/account/profile?error=name");

  await updateUserProfile(session.userId, { name });
  revalidatePath("/account/profile");
  revalidatePath("/workspace");
  redirect("/account/profile?saved=1");
}
