import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { getOrCreatePersonalWorkspace } from "./personal-workspace";

const userIds: string[] = [];

describe("personal workspace", () => {
  afterAll(async () => {
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("creates one private workspace per identity and returns the same workspace on repeat calls", async () => {
    const user = await prisma.user.create({ data: { email: `personal-${randomUUID()}@example.invalid` } });
    userIds.push(user.id);
    const first = await getOrCreatePersonalWorkspace(user.id);
    const second = await getOrCreatePersonalWorkspace(user.id);
    expect(first.id).toBe(second.id);
    expect(first.userId).toBe(user.id);
    expect(first.name).toBe("Personal workspace");
    expect(await prisma.personalWorkspace.count({ where: { userId: user.id } })).toBe(1);
  });
});