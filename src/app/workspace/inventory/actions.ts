"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { createProduct, ProductSkuUnavailableError } from "@/modules/inventory/products";
import { createWarehouse, WarehouseCodeUnavailableError } from "@/modules/inventory/warehouses";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { StockMovementType } from "@prisma/client";
import { createStockMovement, transferStock } from "@/modules/inventory/stock-movements";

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
  if (!productId || !warehouseId || !quantity || !allowedTypes.has(type as StockMovementType)) {
    redirect("/workspace/inventory?error=movement-fields");
  }

  try {
    const tenant = await requireTenantContext();
    await createStockMovement(tenant, {
      productId,
      warehouseId,
      type: type as StockMovementType,
      quantity,
      ...(unitCost ? { unitCost } : {}),
      ...(reference ? { reference } : {}),
      ...(note ? { note } : {}),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/inventory?error=forbidden");
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=movement");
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
    await transferStock(tenant, {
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
