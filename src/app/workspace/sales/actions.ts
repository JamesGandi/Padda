"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createSalesOrder, SalesOrderNumberUnavailableError } from "@/modules/sales/sales-orders";
import { confirmSalesOrder, cancelSalesOrder } from "@/modules/sales/stock-reservations";
import { dispatchSalesOrder } from "@/modules/sales/sales-dispatch";
import { createSalesInvoiceDraft, issueSalesInvoice } from "@/modules/sales/sales-invoices";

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
  try { await dispatchSalesOrder(await requireTenantContext(), { salesOrderId, dispatchNumber, lines: lines.map((line) => line.taxCodeId ? { dispatchLineId: line.dispatchLineId, quantity: line.quantity, taxCodeId: line.taxCodeId } : line) }); }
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
export async function createSalesInvoiceAction(formData: FormData): Promise<void> {
  const salesOrderId = String(formData.get("salesOrderId") ?? "").trim();
  const invoiceNumber = String(formData.get("invoiceNumber") ?? "");
  const dueDate = String(formData.get("dueDate") ?? "").trim();
  const dispatchLineIds = formData.getAll("dispatchLineId").map((value) => String(value).trim());
  const lines = dispatchLineIds.map((dispatchLineId) => ({ dispatchLineId, quantity: String(formData.get("invoiceQuantity_" + dispatchLineId) ?? ""), taxCodeId: String(formData.get("taxCodeId_" + dispatchLineId) ?? "").trim() || undefined, taxRate: String(formData.get("taxRate_" + dispatchLineId) ?? "0") }));
  try { await createSalesInvoiceDraft(await requireTenantContext(), { salesOrderId, invoiceNumber, dueDate: dueDate || undefined, lines: lines.map((line) => line.taxCodeId ? { dispatchLineId: line.dispatchLineId, quantity: line.quantity, taxCodeId: line.taxCodeId } : line) }); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /invoice number.*use/i.test(error.message)) redirect("/workspace/sales?error=invoice_duplicate");
    if (error instanceof Error && /invoice|dispatched|quantity|date|tax/i.test(error.message)) redirect("/workspace/sales?error=invoice");
    throw error;
  }
  revalidatePath("/workspace/sales");
  redirect("/workspace/sales?invoiced=1");
}

export async function issueSalesInvoiceAction(formData: FormData): Promise<void> {
  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  try { await issueSalesInvoice(await requireTenantContext(), invoiceId); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /invoice|dispatched|quantity/i.test(error.message)) redirect("/workspace/sales?error=invoice");
    throw error;
  }
  revalidatePath("/workspace/sales");
  redirect("/workspace/sales?issued=1");
}
