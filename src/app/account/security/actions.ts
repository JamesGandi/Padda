"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { revokeAllOtherSessions, revokeOtherSession } from "@/modules/identity/sessions";

export async function revokeOtherSessionAction(formData: FormData): Promise<void> {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");
  const sessionId = String(formData.get("sessionId") ?? "");
  try {
    await revokeOtherSession(session.userId, sessionId, session.id);
  } catch {
    redirect("/account/security?error=session");
  }
  revalidatePath("/account/security");
  redirect("/account/security?revoked=1");
}

export async function revokeAllOtherSessionsAction(): Promise<void> {
  const session = await getCurrentSession();
  if (!session) redirect("/onboarding");
  await revokeAllOtherSessions(session.userId, session.id);
  revalidatePath("/account/security");
  redirect("/account/security?revoked=all");
}
