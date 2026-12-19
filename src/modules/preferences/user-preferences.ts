import "server-only";

import { ExperienceMode } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const EXPERIENCE_MODES = new Set<string>(Object.values(ExperienceMode));

export function isExperienceMode(value: string): value is ExperienceMode {
  return EXPERIENCE_MODES.has(value);
}

export async function getUserExperiencePreferences(userId: string) {
  if (!userId.trim()) throw new Error("A verified user is required.");

  const preferences = await prisma.userPreference.findUnique({
    where: { userId },
    select: {
      experienceMode: true,
      customExperience: true,
      locale: true,
      timezone: true,
    },
  });

  return preferences ?? {
    experienceMode: ExperienceMode.ADAPTIVE,
    customExperience: null,
    locale: "en-NG",
    timezone: "Africa/Lagos",
  };
}

export async function updateUserExperienceMode(
  userId: string,
  experienceMode: ExperienceMode,
) {
  if (!userId.trim()) throw new Error("A verified user is required.");
  if (!isExperienceMode(experienceMode)) throw new Error("Invalid experience mode.");

  return prisma.userPreference.upsert({
    where: { userId },
    create: { userId, experienceMode },
    update: { experienceMode },
    select: {
      experienceMode: true,
      customExperience: true,
      locale: true,
      timezone: true,
      updatedAt: true,
    },
  });
}
