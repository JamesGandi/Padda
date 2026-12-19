"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createPurchaseOrder, PurchaseOrderNumberUnavailableError } from "@/modules/procurement/purchase-orders";

export async function createPurchaseOrderAction(formData: FormData): Promise<void> {
  const supplierId = String(formData.get("supplierId") ?? "").trim();
  const orderNumber = String(formData.get("orderNumber") ?? "");
  const description = String(formData.get("description") ?? "");
  const quantity = String(formData.get("quantity") ?? "");
  const unitCost = String(formData.get("unitCost") ?? "");
  try {
    await createPurchaseOrder(await requireTenantContext(), { supplierId, orderNumber, lines: [{ description, quantity, unitCost }] });
  } catch (error) {
    if (error instanceof PurchaseOrderNumberUnavailableError) redirect("/workspace/procurement?error=duplicate");
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/procurement?error=forbidden");
    if (error instanceof Error && /supplier|decimal|quantity|unit cost|order number|description|line/i.test(error.message)) redirect("/workspace/procurement?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/procurement");
  redirect("/workspace/procurement?created=1");
}