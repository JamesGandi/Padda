import "server-only";

import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";

export type CreateNotificationInput = {
  recipientUserId: string;
  type: string;
  title: string;
  body: string;
};

/**
 * Create a private in-app notification for an active member of the current
 * organization. This is an in-app persistence boundary only; it does not send
 * email, push messages, or perform background delivery.
 */
export async function createOrganizationNotification(
  tenant: TenantContext,
  input: CreateNotificationInput,
) {
  const recipientUserId = input.recipientUserId.trim();
  const type = input.type.trim();
  const title = input.title.trim();
  const body = input.body.trim();

  if (!recipientUserId) throw new Error("A notification recipient is required.");
  if (!/^[a-z][a-z0-9._-]{1,79}$/.test(type)) throw new Error("Notification type is invalid.");
  if (!title || title.length > 160) throw new Error("Notification title must be between 1 and 160 characters.");
  if (!body || body.length > 2000) throw new Error("Notification body must be between 1 and 2,000 characters.");

  const membership = await prisma.membership.findFirst({
    where: {
      organizationId: tenant.organizationId,
      userId: recipientUserId,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  if (!membership) throw new Error("Notification recipient is not an active member of this organization.");

  return prisma.notification.create({
    data: {
      organizationId: tenant.organizationId,
      recipientUserId,
      type,
      title,
      body,
    },
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      readAt: true,
      createdAt: true,
    },
  });
}

/** Return only the current user's notifications in the active tenant. */
export async function listMyNotifications(tenant: TenantContext, limit = 30) {
  const take = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 30;
  return prisma.notification.findMany({
    where: {
      organizationId: tenant.organizationId,
      recipientUserId: tenant.userId,
    },
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      readAt: true,
      createdAt: true,
    },
    orderBy: [{ readAt: "asc" }, { createdAt: "desc" }],
    take,
  });
}

/** Mark one of the caller's notifications as read; foreign IDs are indistinguishable from missing IDs. */
export async function markMyNotificationRead(tenant: TenantContext, notificationId: string) {
  const id = notificationId.trim();
  if (!id) throw new Error("A notification ID is required.");

  const result = await prisma.notification.updateMany({
    where: {
      id,
      organizationId: tenant.organizationId,
      recipientUserId: tenant.userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  if (result.count === 0) {
    const existing = await prisma.notification.findFirst({
      where: {
        id,
        organizationId: tenant.organizationId,
        recipientUserId: tenant.userId,
      },
      select: { id: true, readAt: true },
    });
    if (!existing) throw new Error("Notification not found.");
    return existing;
  }

  return prisma.notification.findFirstOrThrow({
    where: { id, organizationId: tenant.organizationId, recipientUserId: tenant.userId },
    select: { id: true, readAt: true },
  });
}

/** Mark every unread notification belonging to the caller in this tenant as read. */
export async function markAllMyNotificationsRead(tenant: TenantContext) {
  const result = await prisma.notification.updateMany({
    where: {
      organizationId: tenant.organizationId,
      recipientUserId: tenant.userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });
  return result.count;
}
