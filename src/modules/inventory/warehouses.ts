import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

export type WarehouseInput = {
  code: string;
  name: string;
  address?: string;
};

export type ListWarehousesInput = {
  search?: string;
  includeInactive?: boolean;
  take?: number;
  skip?: number;
};

export class WarehouseCodeUnavailableError extends Error {
  constructor() {
    super("A warehouse with this code already exists in the organization.");
    this.name = "WarehouseCodeUnavailableError";
  }
}

function normalize(input: WarehouseInput) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || code.length > 32) throw new Error("Warehouse code must contain 1–32 characters.");
  if (!name || name.length > 120) throw new Error("Warehouse name must contain 1–120 characters.");
  const address = input.address?.trim() || null;
  return { code, name, address };
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function listWarehouses(
  tenant: TenantContext,
  input: ListWarehousesInput = {},
) {
  assertPermission(tenant, PERMISSIONS.warehousesRead);
  const take = Math.min(Math.max(input.take ?? 50, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const search = input.search?.trim();

  return prisma.warehouse.findMany({
    where: {
      organizationId: tenant.organizationId,
      ...(input.includeInactive ? {} : { isActive: true }),
      ...(search ? {
        OR: [
          { code: { contains: search, mode: "insensitive" } },
          { name: { contains: search, mode: "insensitive" } },
        ],
      } : {}),
    },
    orderBy: [{ name: "asc" }, { code: "asc" }],
    take,
    skip,
  });
}

export async function createWarehouse(
  tenant: TenantContext,
  input: WarehouseInput,
) {
  assertPermission(tenant, PERMISSIONS.warehousesManage);
  const data = normalize(input);

  try {
    return await prisma.$transaction(async (tx) => {
      const warehouse = await tx.warehouse.create({
        data: { ...data, organizationId: tenant.organizationId },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "inventory.warehouse.created",
          entityType: "Warehouse",
          entityId: warehouse.id,
          metadata: { code: warehouse.code },
        },
      });
      return warehouse;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new WarehouseCodeUnavailableError();
    throw error;
  }
}

export async function updateWarehouse(
  tenant: TenantContext,
  warehouseId: string,
  input: WarehouseInput,
) {
  assertPermission(tenant, PERMISSIONS.warehousesManage);
  const data = normalize(input);

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.warehouse.findFirst({
        where: { id: warehouseId, organizationId: tenant.organizationId },
        select: { id: true },
      });
      if (!existing) throw new Error("Warehouse not found.");

      const warehouse = await tx.warehouse.update({
        where: { id: existing.id },
        data,
      });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "inventory.warehouse.updated",
          entityType: "Warehouse",
          entityId: warehouse.id,
          metadata: { code: warehouse.code },
        },
      });
      return warehouse;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new WarehouseCodeUnavailableError();
    throw error;
  }
}

export async function archiveWarehouse(
  tenant: TenantContext,
  warehouseId: string,
) {
  assertPermission(tenant, PERMISSIONS.warehousesManage);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.warehouse.findFirst({
      where: { id: warehouseId, organizationId: tenant.organizationId },
      select: { id: true, isActive: true },
    });
    if (!existing) throw new Error("Warehouse not found.");
    if (!existing.isActive) return existing;

    const warehouse = await tx.warehouse.update({
      where: { id: existing.id },
      data: { isActive: false },
    });
    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "inventory.warehouse.archived",
        entityType: "Warehouse",
        entityId: warehouse.id,
        metadata: {},
      },
    });
    return warehouse;
  });
}
