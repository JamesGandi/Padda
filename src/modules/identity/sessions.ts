import "server-only";

import { prisma } from "@/lib/prisma";

export async function listActiveSessions(userId: string, currentSessionId: string) {
  if (!userId.trim() || !currentSessionId.trim()) throw new Error("A verified session is required.");
  return prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: {
      id: true,
      createdAt: true,
      lastSeenAt: true,
      expiresAt: true,
      userAgent: true,
      ipAddress: true,
    },
    orderBy: [{ lastSeenAt: "desc" }, { createdAt: "desc" }],
    take: 100,
  }).then(sessions => sessions.map(session => ({
    ...session,
    isCurrent: session.id === currentSessionId,
  })));
}

/** Revokes only a session owned by this identity, never the caller's current session. */
export async function revokeOtherSession(userId: string, sessionId: string, currentSessionId: string) {
  if (!userId.trim() || !sessionId.trim() || !currentSessionId.trim()) {
    throw new Error("A verified session is required.");
  }
  if (sessionId === currentSessionId) throw new Error("Use sign out to revoke the current session.");
  const result = await prisma.session.updateMany({
    where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { revokedAt: new Date() },
  });
  if (result.count !== 1) throw new Error("Session not found or already revoked.");
}

export async function revokeAllOtherSessions(userId: string, currentSessionId: string) {
  if (!userId.trim() || !currentSessionId.trim()) throw new Error("A verified session is required.");
  const result = await prisma.session.updateMany({
    where: { userId, id: { not: currentSessionId }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}
