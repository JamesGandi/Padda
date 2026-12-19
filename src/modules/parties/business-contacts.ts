import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export type BusinessContactInput = {
  code: string;
  name: string;
  email?: string;
  phone?: string;
  taxId?: string;
  address?: string;
  notes?: string;
};

function normalize(input: BusinessContactInput) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  const email = input.email?.trim().toLowerCase() || null;
  const phone = input.phone?.trim() || null;
  const taxId = input.taxId?.trim() || null;
  const address = input.address?.trim() || null;
  const notes = input.notes?.trim() || null;
  if (!code || code.length > 64) throw new Error("Code must contain between 1 and 64 characters.");
  if (!name || name.length > 160) throw new Error("Name must contain between 1 and 160 characters.");
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\\.[^\s@]+$/.test(email))) throw new Error("Enter a valid email address.");
  if (phone && phone.length > 40) throw new Error("Phone number is too long.");
  if (taxId && taxId.length > 80) throw new Error("Tax ID is too long.");
  if (address && address.length > 500) throw new Error("Address is too long.");
  if (notes && notes.length > 2000) throw new Error("Notes are too long.");
  return { code, name, email, phone, taxId, address, notes };
}

function isUniqueError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export class BusinessContactCodeUnavailableError extends Error {
  constructor(kind: "customer" | "supplier") {
    super(`A ${kind} with this code already exists in the organization.`);
    this.name = "BusinessContactCodeUnavailableError";
  }
}

export async function listCustomers(tenant: TenantContext, search?: string, includeInactive = false) {
  assertPermission(tenant, PERMISSIONS.customersRead);
  const term = search?.trim();
  return prisma.customer.findMany({
    where: { organizationId: tenant.organizationId, ...(includeInactive ? {} : { isActive: true }),
      ...(term ? { OR: [{ code: { contains: term, mode: "insensitive" } }, { name: { contains: term, mode: "insensitive" } }, { email: { contains: term, mode: "insensitive" } }] } : {}) },
    orderBy: [{ name: "asc" }, { code: "asc" }], take: 100,
  });
}

export async function createCustomer(tenant: TenantContext, input: BusinessContactInput) {
  assertPermission(tenant, PERMISSIONS.customersManage);
  const data = normalize(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({ data: { ...data, organizationId: tenant.organizationId } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "customer.created", entityType: "Customer", entityId: customer.id, metadata: { code: customer.code } } });
      return customer;
    });
  } catch (error) { if (isUniqueError(error)) throw new BusinessContactCodeUnavailableError("customer"); throw error; }
}

export async function archiveCustomer(tenant: TenantContext, customerId: string) {
  assertPermission(tenant, PERMISSIONS.customersManage);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findFirst({ where: { id: customerId, organizationId: tenant.organizationId }, select: { id: true, isActive: true } });
    if (!existing) throw new Error("Customer not found.");
    if (!existing.isActive) return existing;
    const customer = await tx.customer.update({ where: { id: existing.id }, data: { isActive: false } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "customer.archived", entityType: "Customer", entityId: customer.id, metadata: {} } });
    return customer;
  });
}

export async function listSuppliers(tenant: TenantContext, search?: string, includeInactive = false) {
  assertPermission(tenant, PERMISSIONS.suppliersRead);
  const term = search?.trim();
  return prisma.supplier.findMany({
    where: { organizationId: tenant.organizationId, ...(includeInactive ? {} : { isActive: true }),
      ...(term ? { OR: [{ code: { contains: term, mode: "insensitive" } }, { name: { contains: term, mode: "insensitive" } }, { email: { contains: term, mode: "insensitive" } }] } : {}) },
    orderBy: [{ name: "asc" }, { code: "asc" }], take: 100,
  });
}

export async function createSupplier(tenant: TenantContext, input: BusinessContactInput) {
  assertPermission(tenant, PERMISSIONS.suppliersManage);
  const data = normalize(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({ data: { ...data, organizationId: tenant.organizationId } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "supplier.created", entityType: "Supplier", entityId: supplier.id, metadata: { code: supplier.code } } });
      return supplier;
    });
  } catch (error) { if (isUniqueError(error)) throw new BusinessContactCodeUnavailableError("supplier"); throw error; }
}

export async function archiveSupplier(tenant: TenantContext, supplierId: string) {
  assertPermission(tenant, PERMISSIONS.suppliersManage);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.supplier.findFirst({ where: { id: supplierId, organizationId: tenant.organizationId }, select: { id: true, isActive: true } });
    if (!existing) throw new Error("Supplier not found.");
    if (!existing.isActive) return existing;
    const supplier = await tx.supplier.update({ where: { id: existing.id }, data: { isActive: false } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "supplier.archived", entityType: "Supplier", entityId: supplier.id, metadata: {} } });
    return supplier;
  });
}
export async function updateCustomer(tenant: TenantContext, customerId: string, input: BusinessContactInput) {
  assertPermission(tenant, PERMISSIONS.customersManage);
  const data = normalize(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findFirst({ where: { id: customerId, organizationId: tenant.organizationId }, select: { id: true, isActive: true } });
      if (!existing) throw new Error("Customer not found.");
      if (!existing.isActive) throw new Error("Archived customers cannot be edited.");
      const customer = await tx.customer.update({ where: { id: existing.id }, data });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "customer.updated", entityType: "Customer", entityId: customer.id, metadata: { code: customer.code } } });
      return customer;
    });
  } catch (error) { if (isUniqueError(error)) throw new BusinessContactCodeUnavailableError("customer"); throw error; }
}

export async function updateSupplier(tenant: TenantContext, supplierId: string, input: BusinessContactInput) {
  assertPermission(tenant, PERMISSIONS.suppliersManage);
  const data = normalize(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findFirst({ where: { id: supplierId, organizationId: tenant.organizationId }, select: { id: true, isActive: true } });
      if (!existing) throw new Error("Supplier not found.");
      if (!existing.isActive) throw new Error("Archived suppliers cannot be edited.");
      const supplier = await tx.supplier.update({ where: { id: existing.id }, data });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "supplier.updated", entityType: "Supplier", entityId: supplier.id, metadata: { code: supplier.code } } });
      return supplier;
    });
  } catch (error) { if (isUniqueError(error)) throw new BusinessContactCodeUnavailableError("supplier"); throw error; }
}