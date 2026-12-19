import "server-only";

import { prisma } from "@/lib/prisma";

export async function getUserProfile(userId: string) {
  if (!userId.trim()) throw new Error("A verified user is required.");
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, imageUrl: true, emailVerifiedAt: true, createdAt: true },
  });
}

export async function updateUserProfile(userId: string, input: { name: string }) {
  if (!userId.trim()) throw new Error("A verified user is required.");
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error("Profile name must contain between 2 and 120 characters.");
  }
  return prisma.user.update({
    where: { id: userId },
    data: { name },
    select: { id: true, email: true, name: true, imageUrl: true, updatedAt: true },
  });
}
