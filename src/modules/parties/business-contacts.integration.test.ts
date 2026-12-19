import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { archiveCustomer, archiveSupplier, BusinessContactCodeUnavailableError, createCustomer, createSupplier, listCustomers, listSuppliers, updateCustomer, updateSupplier } from "./business-contacts";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("customer and supplier master data", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("isolates customer and supplier records by tenant, enforces permissions and archives without deleting", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: `party-${suffix}@example.invalid` } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Party tenant", slug: `party-${suffix}` } });
    const other = await prisma.organization.create({ data: { name: "Other party tenant", slug: `other-party-${suffix}` } });
    organizationIds.push(organization.id, other.id);
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "test-membership", permissions: new Set([PERMISSIONS.customersRead, PERMISSIONS.customersManage, PERMISSIONS.suppliersRead, PERMISSIONS.suppliersManage]) };
    const customer = await createCustomer(tenant, { code: "cus-001", name: "Northern Stores", email: "BUYER@example.com", phone: "+234 800 000 0000" });
    const supplier = await createSupplier(tenant, { code: "sup-001", name: "Grain Partners" });
    await prisma.customer.create({ data: { organizationId: other.id, code: "CUS-001", name: "Other tenant customer" } });
    expect((await listCustomers(tenant)).map((row) => row.id)).toEqual([customer.id]);
    expect((await listCustomers(tenant, "northern")).map((row) => row.id)).toEqual([customer.id]);
    expect((await listSuppliers(tenant, "grain")).map((row) => row.id)).toEqual([supplier.id]);
    expect((await listSuppliers(tenant)).map((row) => row.id)).toEqual([supplier.id]);
    expect(customer.email).toBe("buyer@example.com");
    await expect(createCustomer(tenant, { code: "CUS-001", name: "Duplicate" })).rejects.toBeInstanceOf(BusinessContactCodeUnavailableError);
    await expect(listCustomers({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
    await expect(archiveCustomer(tenant, "not-owned-by-tenant")).rejects.toThrow("Customer not found.");
    const updatedCustomer = await updateCustomer(tenant, customer.id, { code: "CUS-001", name: "Northern Stores Ltd" });
    const updatedSupplier = await updateSupplier(tenant, supplier.id, { code: "SUP-001", name: "Grain Partners Ltd" });
    expect(updatedCustomer.name).toBe("Northern Stores Ltd");
    expect(updatedSupplier.name).toBe("Grain Partners Ltd");
    await archiveCustomer(tenant, customer.id);
    await archiveSupplier(tenant, supplier.id);
    expect(await listCustomers(tenant)).toHaveLength(0);
    expect(await listSuppliers(tenant)).toHaveLength(0);
    expect(await listCustomers(tenant, undefined, true)).toHaveLength(1);
    expect(await listSuppliers(tenant, undefined, true)).toHaveLength(1);
    const events = await prisma.auditEvent.findMany({ where: { organizationId: organization.id, entityId: { in: [customer.id, supplier.id] } } });
    expect(events.map((event) => event.action).sort()).toEqual(["customer.archived", "customer.created", "customer.updated", "supplier.archived", "supplier.created", "supplier.updated"]);
  });
});