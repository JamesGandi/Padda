import { InventoryCostingMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

export function resolveCostingMethod(
  organizationDefault: InventoryCostingMethod,
  productOverride: InventoryCostingMethod | null | undefined,
): InventoryCostingMethod {
  return productOverride ?? organizationDefault;
}

/** Reads the effective method using tenant-scoped product and organization data. */
export async function getProductCostingMethod(
  tenant: TenantContext,
  productId: string,
) {
  assertPermission(tenant, PERMISSIONS.financeRead);

  const [organization, product] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { defaultCostingMethod: true },
    }),
    prisma.product.findFirst({
      where: {
        id: productId,
        organizationId: tenant.organizationId,
        isActive: true,
      },
      select: { costingMethod: true },
    }),
  ]);

  if (!organization || !product) {
    throw new Error("Organization or active product was not found.");
  }

  return resolveCostingMethod(
    organization.defaultCostingMethod,
    product.costingMethod,
  );
}

/**
 * Changes the organization default or one product override and records the
 * effective-dated policy plus audit event atomically. Changes are prospective:
 * the service never rewrites historical stock movements or valuation records.
 */
export async function setCostingMethod(
  tenant: TenantContext,
  input: {
    method: InventoryCostingMethod;
    productId?: string;
    reason: string;
  },
) {
  assertPermission(tenant, PERMISSIONS.financeManage);

  if (!Object.values(InventoryCostingMethod).includes(input.method)) {
    throw new Error("Unsupported inventory costing method.");
  }

  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 500) {
    throw new Error("Provide a costing-policy reason between 5 and 500 characters.");
  }

  return prisma.$transaction(async (tx) => {
    let productId: string | null = null;

    if (input.productId) {
      const product = await tx.product.findFirst({
        where: {
          id: input.productId,
          organizationId: tenant.organizationId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!product) {
        throw new Error("Active product was not found in this organization.");
      }
      productId = product.id;
      await tx.product.update({
        where: { id: product.id },
        data: { costingMethod: input.method },
      });
    } else {
      await tx.organization.update({
        where: { id: tenant.organizationId },
        data: { defaultCostingMethod: input.method },
      });
    }

    const policy = await tx.inventoryCostingPolicy.create({
      data: {
        organizationId: tenant.organizationId,
        productId,
        method: input.method,
        effectiveFrom: new Date(),
        reason,
      },
    });

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "inventory.costing_policy.changed",
        entityType: "InventoryCostingPolicy",
        entityId: policy.id,
        metadata: {
          productId,
          method: input.method,
          reason,
        },
      },
    });

    return policy;
  });
}
