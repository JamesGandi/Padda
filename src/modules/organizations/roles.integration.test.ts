import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import { listOrganizationRoles } from "./roles";
import type { TenantContext } from "@/lib/tenant";

const organizationIds: string[] = [];

describe("organization role directory integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("returns only roles in the active organization and enforces members.read", async () => {
    const suffix = randomUUID();
    const first = await prisma.organization.create({
      data: { name: "Role directory test", slug: `role-test-${suffix}` },
    });
    const second = await prisma.organization.create({
      data: { name: "Other role directory test", slug: `other-role-test-${suffix}` },
    });
    organizationIds.push(first.id, second.id);

    await prisma.role.createMany({
      data: [
        { organizationId: first.id, name: "Operations", description: "Operational access" },
        { organizationId: first.id, name: "Finance", description: "Finance access" },
        { organizationId: second.id, name: "External secret role" },
      ],
    });

    const tenant: TenantContext = {
      organizationId: first.id,
      organizationName: first.name,
      organizationSlug: first.slug,
      userId: "test-user",
      membershipId: "test-membership",
      permissions: new Set([PERMISSIONS.membersRead]),
    };

    const roles = await listOrganizationRoles(tenant);
    expect(roles.map((role) => role.name).sort()).toEqual(["Finance", "Operations"]);
    await expect(listOrganizationRoles({ ...tenant, permissions: new Set() }))
      .rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
});
