"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createSalesOrder, SalesOrderNumberUnavailableError } from "@/modules/sales/sales-orders";

export async function createSalesOrderAction(formData: FormData): Promise<void> {
  const customerId = String(formData.get("customerId") ?? "").trim();
  const orderNumber = String(formData.get("orderNumber") ?? "");
  const description = String(formData.get("description") ?? "");
  const quantity = String(formData.get("quantity") ?? "");
  const unitPrice = String(formData.get("unitPrice") ?? "");
  try {
    await createSalesOrder(await requireTenantContext(), { customerId, orderNumber, lines: [{ description, quantity, unitPrice }] });
  } catch (error) {
    if (error instanceof SalesOrderNumberUnavailableError) redirect("/workspace/sales?error=duplicate");
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/sales?error=forbidden");
    if (error instanceof Error && /customer|decimal|quantity|unit price|order number|description|line/i.test(error.message)) redirect("/workspace/sales?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/sales");
  redirect("/workspace/sales?created=1");
}