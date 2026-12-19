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
