"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { markAllMyNotificationsRead, markMyNotificationRead } from "@/modules/notifications/notification-service";

export async function markNotificationReadAction(formData: FormData): Promise<void> {
  const id = String(formData.get("notificationId") ?? "").trim();
  if (!id) redirect("/workspace/notifications?error=invalid");
  try {
    await markMyNotificationRead(await requireTenantContext(), id);
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    if (error instanceof Error && error.message === "Notification not found.") redirect("/workspace/notifications?error=not-found");
    throw error;
  }
  revalidatePath("/workspace/notifications");
  redirect("/workspace/notifications");
}

export async function markAllNotificationsReadAction(): Promise<void> {
  try {
    await markAllMyNotificationsRead(await requireTenantContext());
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }
  revalidatePath("/workspace/notifications");
  redirect("/workspace/notifications");
}
