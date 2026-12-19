import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS, ForbiddenPermissionError } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { listOrganizationAuditEvents } from "./audit-history";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization audit history integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("requires audit permission and returns only the active tenant events", async () => {
    const suffix = randomUUID();
    const actor = await prisma.user.create({ data: { email: `audit-${suffix}@example.invalid` } });
    userIds.push(actor.id);
    const [organization, otherOrganization] = await Promise.all([
      prisma.organization.create({ data: { name: "Audit tenant", slug: `audit-${suffix}` } }),
      prisma.organization.create({ data: { name: "Other audit tenant", slug: `audit-other-${suffix}` } }),
    ]);
    organizationIds.push(organization.id, otherOrganization.id);
    await prisma.auditEvent.createMany({ data: [
      { organizationId: organization.id, actorUserId: actor.id, action: "test.visible", entityType: "Test" },
      { organizationId: otherOrganization.id, actorUserId: actor.id, action: "test.hidden", entityType: "Test" },
    ] });
    const base = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: actor.id, membershipId: "membership-test" };
    await expect(listOrganizationAuditEvents({ ...base, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
    const events = await listOrganizationAuditEvents({ ...base, permissions: new Set([PERMISSIONS.auditRead]) });
    expect(events.map((event) => event.action)).toEqual(["test.visible"]);
    expect(events[0].actor?.email).toBe(actor.email);
  });
});
