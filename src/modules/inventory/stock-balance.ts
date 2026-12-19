import { Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { signedQuantity } from "./stock-movements";

/**
 * Calculates stock from the immutable movement ledger.
 * Results are always scoped to the verified organization context.
 */
export async function getWarehouseProductBalance(
  tenant: TenantContext,
  productId: string,
  warehouseId: string,
) {
  assertPermission(tenant, PERMISSIONS.stockRead);

  const rows = await prisma.stockMovement.groupBy({
    by: ["type"],
    where: {
      organizationId: tenant.organizationId,
      productId,
      warehouseId,
    },
    _sum: { quantity: true },
  });

  let balance = new Prisma.Decimal(0);

  for (const row of rows) {
    if (!row._sum.quantity) continue;
    balance = balance.plus(signedQuantity(row.type as StockMovementType, row._sum.quantity));
  }

  return balance;
}

/**
 * Returns current on-hand quantities for every active product/warehouse pair
 * that has ledger activity. Balances are derived from the immutable ledger.
 */
export async function listStockBalances(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.stockRead);

  const [products, warehouses, movementGroups] = await Promise.all([
    prisma.product.findMany({
      where: { organizationId: tenant.organizationId, isActive: true },
      select: { id: true, sku: true, name: true, unit: true },
      orderBy: { name: "asc" },
    }),
    prisma.warehouse.findMany({
      where: { organizationId: tenant.organizationId, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.stockMovement.groupBy({
      by: ["productId", "warehouseId", "type"],
      where: { organizationId: tenant.organizationId },
      _sum: { quantity: true },
    }),
  ]);

  const productById = new Map(products.map((product) => [product.id, product]));
  const warehouseById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const balances = new Map<string, Prisma.Decimal>();

  for (const group of movementGroups) {
    if (!group._sum.quantity) continue;
    const key = `${group.productId}:${group.warehouseId}`;
    const current = balances.get(key) ?? new Prisma.Decimal(0);
    balances.set(
      key,
      current.plus(signedQuantity(group.type as StockMovementType, group._sum.quantity)),
    );
  }

  return Array.from(balances.entries())
    .map(([key, quantity]) => {
      const [productId, warehouseId] = key.split(":");
      const product = productById.get(productId);
      const warehouse = warehouseById.get(warehouseId);
      if (!product || !warehouse) return null;
      return { product, warehouse, quantity };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) =>
      a.product.name.localeCompare(b.product.name) ||
      a.warehouse.name.localeCompare(b.warehouse.name),
    );
}
