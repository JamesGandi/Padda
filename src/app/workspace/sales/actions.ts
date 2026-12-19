"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createSalesOrder, SalesOrderNumberUnavailableError } from "@/modules/sales/sales-orders";
import { confirmSalesOrder, cancelSalesOrder } from "@/modules/sales/stock-reservations";
import { dispatchSalesOrder } from "@/modules/sales/sales-dispatch";

export async function createSalesOrderAction(formData: FormData): Promise<void> {
  const customerId = String(formData.get("customerId") ?? "").trim();
  const orderNumber = String(formData.get("orderNumber") ?? "");
  const description = String(formData.get("description") ?? "");
  const productId = String(formData.get("productId") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "");
  const unitPrice = String(formData.get("unitPrice") ?? "");
  try {
    await createSalesOrder(await requireTenantContext(), { customerId, orderNumber, lines: [{ productId: productId || undefined, description, quantity, unitPrice }] });
  } catch (error) {
    if (error instanceof SalesOrderNumberUnavailableError) redirect("/workspace/sales?error=duplicate");
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /customer|decimal|quantity|unit price|order number|description|line/i.test(error.message)) redirect("/workspace/sales?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/sales");
  redirect("/workspace/sales?created=1");
}
export async function confirmSalesOrderAction(formData: FormData): Promise<void> {
  const salesOrderId = String(formData.get("salesOrderId") ?? "").trim();
  const warehouseId = String(formData.get("warehouseId") ?? "").trim();
  try { await confirmSalesOrder(await requireTenantContext(), salesOrderId, warehouseId); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /stock|warehouse|draft|order|product|available/i.test(error.message)) redirect("/workspace/sales?error=reservation");
    throw error;
  }
  revalidatePath("/workspace/sales");
  revalidatePath("/workspace/inventory");
  redirect("/workspace/sales?confirmed=1");
}

export async function cancelSalesOrderAction(formData: FormData): Promise<void> {
  const salesOrderId = String(formData.get("salesOrderId") ?? "").trim();
  try { await cancelSalesOrder(await requireTenantContext(), salesOrderId); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /order|cancel/i.test(error.message)) redirect("/workspace/sales?error=transition");
    throw error;
  }
  revalidatePath("/workspace/sales");
  redirect("/workspace/sales?cancelled=1");
}
export async function dispatchSalesOrderAction(formData: FormData): Promise<void> {
  const salesOrderId = String(formData.get("salesOrderId") ?? "").trim();
  const dispatchNumber = String(formData.get("dispatchNumber") ?? "");
  const lineIds = formData.getAll("salesOrderLineId").map((value) => String(value).trim());
  const lines = lineIds.map((salesOrderLineId) => ({ salesOrderLineId, quantity: String(formData.get(`quantity_${salesOrderLineId}`) ?? "") }));
  try { await dispatchSalesOrder(await requireTenantContext(), { salesOrderId, dispatchNumber, lines }); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /dispatch|confirmed|reserved|reservation|quantity|warehouse|order|stock/i.test(error.message)) redirect("/workspace/sales?error=dispatch");
    throw error;
  }
  revalidatePath("/workspace/sales");
  revalidatePath("/workspace/inventory");
  revalidatePath("/workspace/inventory/valuation");
  redirect("/workspace/sales?dispatched=1");
}