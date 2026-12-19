import "server-only";

import { prisma } from "@/lib/prisma";

/**
 * Returns the private workspace belonging to the authenticated Padda identity.
 * Callers must derive userId from the server session, never from form input.
 */
export async function getOrCreatePersonalWorkspace(userId: string) {
  if (!userId.trim()) throw new Error("A verified Padda identity is required.");
  return prisma.personalWorkspace.upsert({
    where: { userId },
    create: { userId },
    update: {},
    select: { id: true, userId: true, name: true, createdAt: true, updatedAt: true },
  });
}