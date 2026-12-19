"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/tenant";
import { createProduct, ProductSkuUnavailableError } from "@/modules/inventory/products";
import { createWarehouse, WarehouseCodeUnavailableError } from "@/modules/inventory/warehouses";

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
    if (error instanceof Error && error.name === "ForbiddenPermissionError") {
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
    if (error instanceof Error && error.name === "ForbiddenPermissionError") {
      redirect("/workspace/inventory?error=forbidden");
    }
    throw error;
  }

  revalidatePath("/workspace/inventory");
  redirect("/workspace/inventory?created=warehouse");
}
