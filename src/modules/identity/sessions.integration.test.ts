import { randomBytes, createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { listActiveSessions, revokeAllOtherSessions, revokeOtherSession } from "./sessions";

const userIds: string[] = [];
afterAll(async () => {
  for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Padda ID session management", () => {
  it("lists only the identity's active sessions and revokes only other owned sessions", async () => {
    const suffix = randomBytes(8).toString("hex");
    const user = await prisma.user.create({ data: { email: "identity-session-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const makeSession = () => prisma.session.create({ data: {
      userId: user.id,
      tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
      expiresAt: new Date(Date.now() + 60_000),
      userAgent: "Test browser",
    } });
    const current = await makeSession();
    const other = await makeSession();
    const foreignUser = await prisma.user.create({ data: { email: "identity-foreign-" + suffix + "@example.invalid" } });
    userIds.push(foreignUser.id);
    const foreign = await prisma.session.create({ data: {
      userId: foreignUser.id,
      tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
      expiresAt: new Date(Date.now() + 60_000),
    } });

    const listed = await listActiveSessions(user.id, current.id);
    expect(listed.map(item => item.id)).toContain(current.id);
    expect(listed.map(item => item.id)).toContain(other.id);
    expect(listed.map(item => item.id)).not.toContain(foreign.id);
    expect(listed.find(item => item.id === current.id)?.isCurrent).toBe(true);

    await expect(revokeOtherSession(user.id, current.id, current.id)).rejects.toThrow("current session");
    await expect(revokeOtherSession(user.id, foreign.id, current.id)).rejects.toThrow("not found");
    await revokeOtherSession(user.id, other.id, current.id);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: other.id } })).revokedAt).not.toBeNull();
    expect((await prisma.session.findUniqueOrThrow({ where: { id: current.id } })).revokedAt).toBeNull();

    const extra = await makeSession();
    expect(await revokeAllOtherSessions(user.id, current.id)).toBe(1);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: extra.id } })).revokedAt).not.toBeNull();
  });
});
