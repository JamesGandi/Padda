import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

const INVITATION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export class InvitationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvitationError";
  }
}

/**
 * Creates a seven-day invitation. The raw token is returned once to the
 * authorized caller; only its SHA-256 hash is persisted.
 */
export async function createOrganizationInvitation(
  tenant: TenantContext,
  input: { email: string; roleId: string },
) {
  assertPermission(tenant, PERMISSIONS.membersManage);
  const email = normalizeEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new InvitationError("Enter a valid email address.");
  }

  const role = await prisma.role.findFirst({
    where: { id: input.roleId, organizationId: tenant.organizationId },
    select: { id: true, isSystem: true },
  });
  if (!role || role.isSystem) throw new InvitationError("Choose a non-system role in this organization.");

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existingUser) {
    const membership = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: tenant.organizationId, userId: existingUser.id } },
      select: { status: true },
    });
    if (membership?.status === "ACTIVE") {
      throw new InvitationError("This person is already an active organization member.");
    }
  }

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

  const invitation = await prisma.$transaction(async (tx) => {
    await tx.organizationInvitation.updateMany({
      where: { organizationId: tenant.organizationId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    const created = await tx.organizationInvitation.create({
      data: {
        organizationId: tenant.organizationId,
        email,
        roleId: role.id,
        invitedByUserId: tenant.userId,
        tokenHash,
        expiresAt,
      },
      select: { id: true, email: true, expiresAt: true },
    });

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "organization.invitation.created",
        entityType: "OrganizationInvitation",
        entityId: created.id,
        metadata: { email, roleId: role.id, expiresAt: expiresAt.toISOString() },
      },
    });
    return created;
  });

  return { invitation, token: rawToken };
}

/** Accepts an invitation only for the currently authenticated, verified email. */
export async function acceptOrganizationInvitation(userId: string, rawToken: string) {
  if (!userId.trim() || !rawToken || rawToken.length > 256) {
    throw new InvitationError("This invitation is invalid or has expired.");
  }

  return prisma.$transaction(async (tx) => {
    const invitation = await tx.organizationInvitation.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: { role: { select: { id: true, organizationId: true } } },
    });
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date()) {
      throw new InvitationError("This invitation is invalid or has expired.");
    }

    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user || !user.emailVerifiedAt || normalizeEmail(user.email) !== invitation.email) {
      throw new InvitationError("Sign in with the verified email address that received this invitation.");
    }

    const existingMembership = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId } },
      select: { status: true },
    });
    if (existingMembership?.status === "SUSPENDED") {
      throw new InvitationError("This organization membership is suspended. Contact an administrator.");
    }
    if (existingMembership?.status === "ACTIVE") {
      throw new InvitationError("You are already an active member of this organization.");
    }

    const membership = await tx.membership.upsert({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId } },
      create: {
        organizationId: invitation.organizationId,
        userId,
        status: "ACTIVE",
        joinedAt: new Date(),
      },
      update: { status: "ACTIVE", joinedAt: new Date() },
      select: { id: true },
    });

    await tx.membershipRole.deleteMany({
      where: { organizationId: invitation.organizationId, membershipId: membership.id },
    });
    await tx.membershipRole.create({
      data: {
        organizationId: invitation.organizationId,
        membershipId: membership.id,
        roleId: invitation.roleId,
      },
    });

    const accepted = await tx.organizationInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (accepted.count !== 1) throw new InvitationError("This invitation has already been used.");

    await tx.auditEvent.create({
      data: {
        organizationId: invitation.organizationId,
        actorUserId: userId,
        action: "organization.invitation.accepted",
        entityType: "Membership",
        entityId: membership.id,
        metadata: { invitationId: invitation.id, roleId: invitation.roleId },
      },
    });

    return { organizationId: invitation.organizationId, membershipId: membership.id };
  }, { isolationLevel: "Serializable" });
}

export async function revokeOrganizationInvitation(tenant: TenantContext, invitationId: string) {
  assertPermission(tenant, PERMISSIONS.membersManage);
  const result = await prisma.$transaction(async (tx) => {
    const changed = await tx.organizationInvitation.updateMany({
      where: {
        id: invitationId,
        organizationId: tenant.organizationId,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (changed.count !== 1) throw new InvitationError("That pending invitation could not be revoked.");

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "organization.invitation.revoked",
        entityType: "OrganizationInvitation",
        entityId: invitationId,
      },
    });
    return changed.count;
  });
  return result;
}
