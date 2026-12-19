import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

/**
 * Summarizes signed valuation postings by product and warehouse.
 * Values are derived from the immutable valuation ledger, not current cost
 * settings, so changing FIFO / weighted average never rewrites this report.
 */
export async function listInventoryValuationSummary(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);

  const [groups, products, warehouses, organization] = await Promise.all([
    prisma.inventoryValuationEntry.groupBy({
      by: ["productId", "warehouseId", "currency"],
      where: { organizationId: tenant.organizationId },
      _sum: { quantityDelta: true, valueDelta: true },
      orderBy: [{ productId: "asc" }, { warehouseId: "asc" }],
    }),
    prisma.product.findMany({
      where: { organizationId: tenant.organizationId },
      select: { id: true, sku: true, name: true, unit: true },
    }),
    prisma.warehouse.findMany({
      where: { organizationId: tenant.organizationId },
      select: { id: true, code: true, name: true },
    }),
    prisma.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { currency: true },
    }),
  ]);

  const productById = new Map(products.map((item) => [item.id, item]));
  const warehouseById = new Map(warehouses.map((item) => [item.id, item]));

  return {
    currency: organization?.currency ?? "NGN",
    rows: groups.flatMap((group) => {
      const product = productById.get(group.productId);
      const warehouse = warehouseById.get(group.warehouseId);
      if (!product || !warehouse) return [];
      return [{
        product,
        warehouse,
        currency: group.currency,
        quantity: group._sum.quantityDelta,
        carryingValue: group._sum.valueDelta,
      }];
    }).sort((a, b) =>
      a.product.name.localeCompare(b.product.name) ||
      a.warehouse.name.localeCompare(b.warehouse.name),
    ),
  };
}
