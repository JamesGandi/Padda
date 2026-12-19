import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createEmployee, listEmployees, updateEmployeeProfile, updateEmployeeStatus } from "./employees";

const organizationIds: string[] = [];
const userIds: string[] = [];
afterAll(async () => { for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined); for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined); await prisma.$disconnect(); });

describe("employee management", () => {
  it("creates tenant-scoped employee records, audits status changes and protects terminated records", async () => {
    const suffix = randomUUID();
    const actor = await prisma.user.create({ data: { email: "people-" + suffix + "@example.invalid" } }); userIds.push(actor.id);
    const organization = await prisma.organization.create({ data: { name: "People tenant", slug: "people-" + suffix } }); organizationIds.push(organization.id);
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: actor.id, membershipId: "people-test", permissions: new Set([PERMISSIONS.employeesRead, PERMISSIONS.employeesManage]) };
    const employee = await createEmployee(tenant, { employeeNumber: "EMP-001", firstName: "Ada", lastName: "Okafor", workEmail: "ada@example.invalid", jobTitle: "Operations manager", department: "Operations", employmentType: "FULL_TIME", startDate: "2026-01-05" });
    expect(employee.status).toBe("ACTIVE");
    const edited = await updateEmployeeProfile(tenant, employee.id, { firstName: "Ada-Mae", lastName: "Okafor", workEmail: "ada.updated@example.invalid", phone: "+2348000000000", jobTitle: "Senior operations manager", department: "Operations", employmentType: "FULL_TIME", startDate: "2026-01-06" });
    expect(edited.firstName).toBe("Ada-Mae");
    expect(edited.jobTitle).toBe("Senior operations manager");
    await expect(updateEmployeeProfile(tenant, "foreign-employee-id", { firstName: "X", lastName: "Y", jobTitle: "Z", employmentType: "FULL_TIME", startDate: "2026-01-01" })).rejects.toThrow("Employee not found");
    await expect(updateEmployeeProfile(tenant, employee.id, { firstName: "Ada", lastName: "Okafor", jobTitle: "Manager", employmentType: "FULL_TIME", startDate: "2026-02-30" })).rejects.toThrow("Start date is invalid");
    const membership = await prisma.membership.create({ data: { organizationId: organization.id, userId: actor.id, status: "ACTIVE", joinedAt: new Date() } });
    const linked = await createEmployee(tenant, { employeeNumber: "EMP-002", firstName: "Tomi", lastName: "Adebayo", jobTitle: "Accountant", startDate: "2026-02-01", userId: actor.id });
    expect(linked.userId).toBe(actor.id);
    const outsider = await prisma.user.create({ data: { email: "outsider-" + suffix + "@example.invalid" } }); userIds.push(outsider.id);
    await expect(createEmployee(tenant, { employeeNumber: "EMP-003", firstName: "Outside", lastName: "Identity", jobTitle: "Analyst", startDate: "2026-02-01", userId: outsider.id })).rejects.toThrow("active membership");
    expect(membership.status).toBe("ACTIVE");
    expect((await listEmployees(tenant)).map(x => x.id)).toEqual([linked.id, employee.id]);
    await expect(listEmployees({ ...tenant, organizationId: "another-tenant" })).resolves.toEqual([]);
    await expect(createEmployee(tenant, { employeeNumber: "EMP-001", firstName: "Duplicate", lastName: "Employee", jobTitle: "Analyst", startDate: "2026-01-01" })).rejects.toThrow("already in use");
    const leave = await updateEmployeeStatus(tenant, employee.id, "ON_LEAVE");
    expect(leave.status).toBe("ON_LEAVE");
    const terminated = await updateEmployeeStatus(tenant, employee.id, "TERMINATED");
    expect(terminated.endDate).not.toBeNull();
    await expect(updateEmployeeStatus(tenant, employee.id, "ACTIVE")).rejects.toThrow("cannot be reactivated");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, entityType: "Employee", entityId: employee.id } })).toBe(4);
    await expect(listEmployees({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
  });
});
