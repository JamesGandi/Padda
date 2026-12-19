import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export type CreateEmployeeInput = {
  employeeNumber: string; firstName: string; lastName: string; workEmail?: string;
  phone?: string; jobTitle: string; department?: string; employmentType?: string;
  startDate: string; userId?: string;
};

const clean = (value: string | undefined, label: string, max: number, required = false) => {
  const result = value?.trim() ?? "";
  if (required && !result) throw new Error(label + " is required.");
  if (result.length > max) throw new Error(label + " is too long.");
  return result || null;
};

export async function listEmployees(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.employeesRead);
  return prisma.employee.findMany({
    where: { organizationId: tenant.organizationId },
    include: { user: { select: { id: true, email: true, emailVerifiedAt: true } } },
    orderBy: [{ status: "asc" }, { lastName: "asc" }, { firstName: "asc" }], take: 500,
  });
}

export async function createEmployee(tenant: TenantContext, input: CreateEmployeeInput) {
  assertPermission(tenant, PERMISSIONS.employeesManage);
  const employeeNumber = clean(input.employeeNumber, "Employee number", 64, true)!.toUpperCase();
  const firstName = clean(input.firstName, "First name", 100, true)!;
  const lastName = clean(input.lastName, "Last name", 100, true)!;
  const jobTitle = clean(input.jobTitle, "Job title", 120, true)!;
  const workEmail = clean(input.workEmail, "Work email", 254);
  if (workEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) throw new Error("Work email is invalid.");
  const employmentType = (input.employmentType || "FULL_TIME").trim().toUpperCase();
  if (!["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY", "INTERN"].includes(employmentType)) throw new Error("Employment type is invalid.");
  const startDate = new Date(input.startDate);
  if (!input.startDate || !Number.isFinite(startDate.getTime())) throw new Error("Start date is invalid.");
  const userId = clean(input.userId, "Padda user ID", 128);
  try {
    return await prisma.$transaction(async tx => {
      if (userId) {
        const membership = await tx.membership.findFirst({ where: { organizationId: tenant.organizationId, userId, status: "ACTIVE" }, select: { id: true } });
        if (!membership) throw new Error("Linked Padda identity must have an active membership in this organization.");
      }
      const employee = await tx.employee.create({ data: {
        organizationId: tenant.organizationId, employeeNumber, firstName, lastName, workEmail,
        phone: clean(input.phone, "Phone", 40), jobTitle, department: clean(input.department, "Department", 100),
        employmentType, startDate, userId,
      } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId,
        action: "people.employee.created", entityType: "Employee", entityId: employee.id,
        metadata: { employeeNumber, department: employee.department, employmentType } } });
      return employee;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Employee number or linked identity is already in use in this organization.");
    throw error;
  }
}


export type UpdateEmployeeProfileInput = { firstName: string; lastName: string; workEmail?: string; phone?: string; jobTitle: string; department?: string; employmentType: string; startDate: string };

export async function updateEmployeeProfile(tenant: TenantContext, employeeId: string, input: UpdateEmployeeProfileInput) {
  assertPermission(tenant, PERMISSIONS.employeesManage);
  if (!employeeId.trim()) throw new Error("Employee ID is required.");
  const firstName = clean(input.firstName, "First name", 100, true)!;
  const lastName = clean(input.lastName, "Last name", 100, true)!;
  const jobTitle = clean(input.jobTitle, "Job title", 120, true)!;
  const workEmail = clean(input.workEmail, "Work email", 254);
  if (workEmail && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(workEmail)) throw new Error("Work email is invalid.");
  const phone = clean(input.phone, "Phone", 40);
  const department = clean(input.department, "Department", 100);
  const employmentType = input.employmentType.trim().toUpperCase();
  if (!["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY", "INTERN"].includes(employmentType)) throw new Error("Employment type is invalid.");
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(input.startDate)) throw new Error("Start date is invalid.");
  const startDate = new Date(input.startDate + "T00:00:00.000Z");
  if (!Number.isFinite(startDate.getTime()) || startDate.toISOString().slice(0, 10) !== input.startDate) throw new Error("Start date is invalid.");
  return prisma.$transaction(async tx => {
    const employee = await tx.employee.findFirst({ where: { id: employeeId, organizationId: tenant.organizationId } });
    if (!employee) throw new Error("Employee not found.");
    if (employee.status === "TERMINATED") throw new Error("Terminated employment records cannot be edited.");
    const updated = await tx.employee.update({ where: { id: employee.id }, data: { firstName, lastName, workEmail, phone, jobTitle, department, employmentType, startDate } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "people.employee.profile_updated", entityType: "Employee", entityId: employee.id, metadata: { changedFields: ["firstName", "lastName", "workEmail", "phone", "jobTitle", "department", "employmentType", "startDate"] } } });
    return updated;
  });
}

export async function updateEmployeeStatus(tenant: TenantContext, employeeId: string, status: "ACTIVE" | "ON_LEAVE" | "TERMINATED") {
  assertPermission(tenant, PERMISSIONS.employeesManage);
  if (!employeeId.trim()) throw new Error("Employee ID is required.");
  return prisma.$transaction(async tx => {
    const employee = await tx.employee.findFirst({ where: { id: employeeId, organizationId: tenant.organizationId } });
    if (!employee) throw new Error("Employee not found.");
    if (employee.status === "TERMINATED" && status !== "TERMINATED") throw new Error("Terminated employment records cannot be reactivated; create a new employment record.");
    if (employee.status === status) return employee;
    const updated = await tx.employee.update({ where: { id: employee.id }, data: { status, ...(status === "TERMINATED" ? { endDate: new Date() } : status === "ACTIVE" ? { endDate: null } : {}) } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId,
      action: "people.employee.status_changed", entityType: "Employee", entityId: employee.id,
      metadata: { from: employee.status, to: status } } });
    return updated;
  });
}
