import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";

export const SESSION_COOKIE = "padda_session";
const LEGACY_SESSION_COOKIE = "nexuserp_session";
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 30;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function clearSessionCookies(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  cookieStore.delete(SESSION_COOKIE);
  cookieStore.delete(LEGACY_SESSION_COOKIE);
}

/**
 * Issues a database-backed session for a user whose identity has already
 * been verified by the authentication layer. Never call with a browser-
 * supplied user ID.
 */
export async function issueSession(
  verifiedUserId: string,
  metadata?: { userAgent?: string; ipAddress?: string },
): Promise<void> {
  if (!verifiedUserId.trim()) throw new Error("A verified user is required.");

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await prisma.session.create({
    data: {
      userId: verifiedUserId,
      tokenHash: hashToken(token),
      expiresAt,
      userAgent: metadata?.userAgent?.slice(0, 512),
      ipAddress: metadata?.ipAddress?.slice(0, 64),
    },
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  cookieStore.delete(LEGACY_SESSION_COOKIE);
}

export async function getCurrentSession() {
  const cookieStore = await cookies();
  const currentToken = cookieStore.get(SESSION_COOKIE)?.value;
  const legacyToken = cookieStore.get(LEGACY_SESSION_COOKIE)?.value;
  const token = currentToken ?? legacyToken;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      revokedAt: true,
      lastSeenAt: true,
      user: { select: { id: true, email: true, name: true } },
    },
  });

  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    clearSessionCookies(cookieStore);
    return null;
  }

  const now = new Date();
  if (now.getTime() - session.lastSeenAt.getTime() >= 5 * 60 * 1000) {
    await prisma.session.updateMany({
      where: { id: session.id, revokedAt: null, expiresAt: { gt: now } },
      data: { lastSeenAt: now },
    });
  }

  if (legacyToken && !currentToken) {
    cookieStore.set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: session.expiresAt,
    });
    cookieStore.delete(LEGACY_SESSION_COOKIE);
  }

  return session;
}

export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value ?? cookieStore.get(LEGACY_SESSION_COOKIE)?.value;

  if (token) {
    await prisma.session.updateMany({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  clearSessionCookies(cookieStore);
}
