import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import {
  createOrganizationNotification,
  listMyNotifications,
  markAllMyNotificationsRead,
  markMyNotificationRead,
} from "./notification-service";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("tenant-scoped in-app notifications", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("creates notifications only for active tenant members and keeps them private to recipients", async () => {
    const suffix = randomUUID();
    const [actor, recipient, otherUser, inactiveUser] = await Promise.all([
      prisma.user.create({ data: { email: `notify-actor-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `notify-recipient-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `notify-other-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `notify-inactive-${suffix}@example.invalid` } }),
    ]);
    userIds.push(actor.id, recipient.id, otherUser.id, inactiveUser.id);

    const [organization, otherOrganization] = await Promise.all([
      prisma.organization.create({ data: { name: "Notification tenant", slug: `notify-${suffix}` } }),
      prisma.organization.create({ data: { name: "Other notification tenant", slug: `notify-other-${suffix}` } }),
    ]);
    organizationIds.push(organization.id, otherOrganization.id);

    await prisma.membership.createMany({ data: [
      { organizationId: organization.id, userId: actor.id, status: "ACTIVE", joinedAt: new Date() },
      { organizationId: organization.id, userId: recipient.id, status: "ACTIVE", joinedAt: new Date() },
      { organizationId: organization.id, userId: inactiveUser.id, status: "SUSPENDED" },
      { organizationId: otherOrganization.id, userId: otherUser.id, status: "ACTIVE", joinedAt: new Date() },
    ] });

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: actor.id,
      membershipId: "notification-test-membership",
      permissions: new Set(),
    };
    const recipientTenant = { ...tenant, userId: recipient.id, membershipId: "recipient-test-membership" };

    const notification = await createOrganizationNotification(tenant, {
      recipientUserId: recipient.id,
      type: "purchase.approval_requested",
      title: "Approval required",
      body: "A purchase order needs your review.",
    });

    expect(await listMyNotifications(tenant)).toHaveLength(0);
    expect(await listMyNotifications(recipientTenant)).toMatchObject([
      { id: notification.id, title: "Approval required", readAt: null },
    ]);
    await expect(createOrganizationNotification(tenant, {
      recipientUserId: inactiveUser.id,
      type: "test.event",
      title: "Not delivered",
      body: "Suspended members must not receive new tenant notifications.",
    })).rejects.toThrow("not an active member");

    await prisma.notification.create({
      data: {
        organizationId: otherOrganization.id,
        recipientUserId: otherUser.id,
        type: "test.other_tenant",
        title: "Other tenant",
        body: "Must remain isolated.",
      },
    });
    expect(await listMyNotifications({ ...recipientTenant, organizationId: otherOrganization.id, userId: otherUser.id })).toHaveLength(1);
    expect(await listMyNotifications(recipientTenant)).toHaveLength(1);
  });

  it("marks only the caller's own tenant notifications as read and supports bulk read", async () => {
    const suffix = randomUUID();
    const [user, otherUser] = await Promise.all([
      prisma.user.create({ data: { email: `notify-read-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `notify-read-other-${suffix}@example.invalid` } }),
    ]);
    userIds.push(user.id, otherUser.id);
    const organization = await prisma.organization.create({ data: { name: "Notification read tenant", slug: `notify-read-${suffix}` } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "notification-read-test",
      permissions: new Set(),
    };
    const [own, foreign] = await Promise.all([
      prisma.notification.create({ data: { organizationId: organization.id, recipientUserId: user.id, type: "sales.order_created", title: "Order created", body: "Your order was created." } }),
      prisma.notification.create({ data: { organizationId: organization.id, recipientUserId: otherUser.id, type: "sales.order_created", title: "Private order", body: "This belongs to another user." } }),
    ]);

    await expect(markMyNotificationRead(tenant, foreign.id)).rejects.toThrow("Notification not found.");
    const read = await markMyNotificationRead(tenant, own.id);
    expect(read.readAt).toBeInstanceOf(Date);
    expect((await markMyNotificationRead(tenant, own.id)).readAt).toBeInstanceOf(Date);
    expect(await markAllMyNotificationsRead(tenant)).toBe(0);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: foreign.id } })).readAt).toBeNull();
  });

  it("validates notification content and clamps list limits", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `notify-validation-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Notification validation tenant", slug: `notify-validation-${suffix}` } });
    organizationIds.push(organization.id);
    await prisma.membership.create({ data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() } });
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "notification-validation-test",
      permissions: new Set(),
    };
    await expect(createOrganizationNotification(tenant, {
      recipientUserId: user.id, type: "INVALID TYPE", title: "Title", body: "Body",
    })).rejects.toThrow("Notification type is invalid.");
    await expect(createOrganizationNotification(tenant, {
      recipientUserId: user.id, type: "test.valid", title: "", body: "Body",
    })).rejects.toThrow("Notification title");
    expect(await listMyNotifications(tenant, 0)).toHaveLength(0);
  });
});
