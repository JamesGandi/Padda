"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createPurchaseOrder, PurchaseOrderNumberUnavailableError, submitPurchaseOrderForApproval } from "@/modules/procurement/purchase-orders";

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

export async function decidePurchaseOrderAction(formData: FormData): Promise<void> {
  const purchaseOrderId = String(formData.get("purchaseOrderId") ?? "").trim();
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "cancel") redirect("/workspace/procurement?error=invalid");
  try {
    const { decidePurchaseOrder } = await import("@/modules/procurement/purchase-orders");
    await decidePurchaseOrder(await requireTenantContext(), purchaseOrderId, "cancel");
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/procurement?error=forbidden");
    if (error instanceof Error && /draft purchase order|required/i.test(error.message)) redirect("/workspace/procurement?error=transition");
    throw error;
  }
  revalidatePath("/workspace/procurement");
  redirect("/workspace/procurement?updated=1");
}


export async function receivePurchaseOrderAction(formData: FormData): Promise<void> {
  const purchaseOrderId = String(formData.get("purchaseOrderId") ?? "").trim();
  const purchaseOrderLineId = String(formData.get("purchaseOrderLineId") ?? "").trim();
  const receiptNumber = String(formData.get("receiptNumber") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "");
  try {
    const { receivePurchaseOrder } = await import("@/modules/procurement/goods-receipts");
    await receivePurchaseOrder(await requireTenantContext(), { purchaseOrderId, receiptNumber, warehouseId, lines: [{ purchaseOrderLineId, quantity }] });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/procurement?error=forbidden");
    if (error instanceof Error && /receipt|quantity|approved|outstanding|product|warehouse|purchase order/i.test(error.message)) redirect("/workspace/procurement?error=receipt");
    throw error;
  }
  revalidatePath("/workspace/procurement");
  revalidatePath("/workspace/inventory");
  revalidatePath("/workspace/inventory/valuation");
  redirect("/workspace/procurement?received=1");
}


export async function submitPurchaseOrderForApprovalAction(formData: FormData): Promise<void> {
  const purchaseOrderId = String(formData.get("purchaseOrderId") ?? "").trim();
  try {
    await submitPurchaseOrderForApproval(await requireTenantContext(), purchaseOrderId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/procurement?error=forbidden");
    if (error instanceof Error && /workflow/i.test(error.message)) redirect("/workspace/procurement?error=no-workflow");
    if (error instanceof Error && /draft purchase order|purchase order is required/i.test(error.message)) redirect("/workspace/procurement?error=transition");
    throw error;
  }
  revalidatePath("/workspace/procurement");
  revalidatePath("/workspace/approvals");
  redirect("/workspace/procurement?submitted=1");
}
