import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { getBusinessDashboard } from "./business-dashboard";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("permission-aware business dashboard", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("returns only metrics the active member is permitted to read", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "dashboard-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Dashboard tenant", slug: "dashboard-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "dashboard-test",
      permissions: new Set([PERMISSIONS.productsRead, PERMISSIONS.salesRead]),
    };

    const dashboard = await getBusinessDashboard(tenant);
    expect(dashboard.products).toBe(0);
    expect(dashboard.salesOrders).toBe(0);
    expect(dashboard.openSalesOrders).toBe(0);
    expect(dashboard.customers).toBeNull();
    expect(dashboard.suppliers).toBeNull();
    expect(dashboard.purchaseOrders).toBeNull();
    expect(dashboard.unpaidInvoices).toBeNull();
    expect(dashboard.postedJournals).toBeNull();
  });
});
