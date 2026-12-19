"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { createProduct, updateProduct, archiveProduct, ProductSkuUnavailableError } from "@/modules/inventory/products";
import { createWarehouse, updateWarehouse, archiveWarehouse, WarehouseCodeUnavailableError } from "@/modules/inventory/warehouses";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { StockMovementType } from "@prisma/client";
import { postValuedStockMovement, postValuedStockTransfer, postValuedStockReconciliation } from "@/modules/inventory/valuation-posting";
import { setCostingMethod } from "@/modules/inventory/costing-policy";
import { InventoryCostingMethod } from "@prisma/client";

export async function createProductAction(formData: FormData): Promise<void> {
  const sku = String(formData.get("sku") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const unit = String(formData.get("unit") ?? "pcs").trim();

  if (!sku || !name || !unit) redirect("/workspace/inventory?error=product-fields");

  try {
    const tenant = await requireTenantContext();
    await createProduct(tenant, { sku, name, unit });
  } catch (error) {
    if (error instanceof ProductSkuUnavailableError) {
      redirect("/workspace/inventory?error=product-sku");
    }
    if (error instanceof ForbiddenPermissionError) {
      redirect("/workspace/inventory?error=forbidden");
    }
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=product");
}

export async function createWarehouseAction(formData: FormData): Promise<void> {
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();

  if (!code || !name) redirect("/workspace/inventory?error=warehouse-fields");

  try {
    const tenant = await requireTenantContext();
    await createWarehouse(tenant, { code, name, address });
  } catch (error) {
    if (error instanceof WarehouseCodeUnavailableError) {
      redirect("/workspace/inventory?error=warehouse-code");
    }
    if (error instanceof ForbiddenPermissionError) {
      redirect("/workspace/inventory?error=forbidden");
    }
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=warehouse");
}

export async function createStockMovementAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  const type = String(formData.get("type") ?? "");
  const quantity = String(formData.get("quantity") ?? "").trim();
  const unitCost = String(formData.get("unitCost") ?? "").trim();
  const reference = String(formData.get("reference") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  const allowedTypes = new Set<StockMovementType>([
    StockMovementType.RECEIPT,
    StockMovementType.ISSUE,
    StockMovementType.ADJUSTMENT_IN,
    StockMovementType.ADJUSTMENT_OUT,
  ]);
  if (!productId || !warehouseId || !/^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?$/.test(quantity) || !allowedTypes.has(type as StockMovementType) ||
      (unitCost && !/^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?$/.test(unitCost))) {
    redirect("/workspace/inventory?error=movement-fields");
  }

  try {
    const tenant = await requireTenantContext();
    const movementInput = {
      productId,
      warehouseId,
      type: type as StockMovementType,
      quantity,
      ...(unitCost ? { unitCost } : {}),
      ...(reference ? { reference } : {}),
      ...(note ? { note } : {}),
    };
    await postValuedStockMovement(tenant, {
      ...movementInput,
      type: type as "RECEIPT" | "ISSUE" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT",
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    if (error instanceof Error && error.message.includes("unit cost")) redirect("/workspace/inventory?error=movement-cost");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=movement");
}

export async function postOpeningStockAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "").trim();
  const unitCost = String(formData.get("unitCost") ?? "").trim();
  const reference = String(formData.get("reference") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  if (!productId || !warehouseId ||
      !/^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?$/.test(quantity) ||
      !/^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?$/.test(unitCost) ||
      !reference || reference.length > 100) {
    redirect("/workspace/inventory?error=opening-stock-fields");
  }

  try {
    const tenant = await requireTenantContext();
    await postValuedStockMovement(tenant, {
      productId,
      warehouseId,
      type: "RECEIPT",
      quantity,
      unitCost,
      reference: `OPENING-${reference}`,
      note: note ? `Opening stock: ${note}` : "Opening stock balance",
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    if (error instanceof Error && error.message.includes("unit cost")) redirect("/workspace/inventory?error=opening-stock-fields");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=opening-stock");
}

export async function transferStockAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const sourceWarehouseId = String(formData.get("sourceWarehouseId") ?? "").trim();
  const destinationWarehouseId = String(formData.get("destinationWarehouseId") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  if (!productId || !sourceWarehouseId || !destinationWarehouseId || !quantity) {
    redirect("/workspace/inventory?error=transfer-fields");
  }

  try {
    const tenant = await requireTenantContext();
    await postValuedStockTransfer(tenant, {
      productId,
      sourceWarehouseId,
      destinationWarehouseId,
      quantity,
      ...(note ? { note } : {}),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    if (error instanceof Error && error.message.includes("must be different")) {
      redirect("/workspace/inventory?error=transfer-same-warehouse");
    }
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=transfer");
}


export async function updateProductAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const sku = String(formData.get("sku") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim();

  if (!productId || !sku || !name || !unit) redirect("/workspace/inventory?error=product-fields");

  try {
    const tenant = await requireTenantContext();
    await updateProduct(tenant, productId, { sku, name, unit });
  } catch (error) {
    if (error instanceof ProductSkuUnavailableError) redirect("/workspace/inventory?error=product-sku");
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?updated=product");
}

export async function archiveProductAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  if (!productId) redirect("/workspace/inventory?error=product-fields");

  try {
    const tenant = await requireTenantContext();
    await archiveProduct(tenant, productId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?archived=product");
}

export async function updateWarehouseAction(formData: FormData): Promise<void> {
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();

  if (!warehouseId || !code || !name) redirect("/workspace/inventory?error=warehouse-fields");

  try {
    const tenant = await requireTenantContext();
    await updateWarehouse(tenant, warehouseId, { code, name, address });
  } catch (error) {
    if (error instanceof WarehouseCodeUnavailableError) redirect("/workspace/inventory?error=warehouse-code");
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?updated=warehouse");
}

export async function archiveWarehouseAction(formData: FormData): Promise<void> {
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  if (!warehouseId) redirect("/workspace/inventory?error=warehouse-fields");

  try {
    const tenant = await requireTenantContext();
    await archiveWarehouse(tenant, warehouseId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?archived=warehouse");
}


export async function reconcileStockAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  const countedQuantity = String(formData.get("countedQuantity") ?? "").trim();
  const surplusUnitCost = String(formData.get("surplusUnitCost") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  if (!productId || !warehouseId || !/^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,4})?$/.test(countedQuantity)) {
    redirect("/workspace/inventory?error=reconciliation-fields");
  }

  try {
    const tenant = await requireTenantContext();
    const result = await postValuedStockReconciliation(tenant, {
      productId,
      warehouseId,
      countedQuantity,
      ...(surplusUnitCost ? { surplusUnitCost } : {}),
      ...(note ? { note } : {}),
    });
    revalidatePath("/workspace/inventory");
    redirect(`/workspace/inventory?reconciled=${result.difference.isZero() ? "unchanged" : "adjusted"}`);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    if (error instanceof Error && error.message.includes("unit cost")) redirect("/workspace/inventory?error=reconciliation-cost");
    throw error;
  }
}


export async function setCostingMethodAction(formData: FormData): Promise<void> {
  const productId = String(formData.get("productId") ?? "").trim();
  const rawMethod = String(formData.get("method") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  const method = rawMethod === "INHERIT"
    ? null
    : rawMethod as InventoryCostingMethod;

  if (!reason || (rawMethod !== "INHERIT" && !Object.values(InventoryCostingMethod).includes(method as InventoryCostingMethod))) {
    redirect("/workspace/inventory?error=costing-fields");
  }

  try {
    const tenant = await requireTenantContext();
    await setCostingMethod(tenant, {
      ...(productId ? { productId } : {}),
      method,
      reason,
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    if (error instanceof Error && error.message.includes("costing")) {
      redirect("/workspace/inventory?error=costing-fields");
    }
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?updated=costing");
}
