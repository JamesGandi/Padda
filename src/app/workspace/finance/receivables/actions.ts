"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { allocateCustomerPayment, recordCustomerPayment } from "@/modules/finance/accounts-receivable";

export async function recordCustomerPaymentAction(formData: FormData): Promise<void> {
  const customerId = String(formData.get("customerId") ?? "").trim();
  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  const paymentNumber = String(formData.get("paymentNumber") ?? "");
  const amount = String(formData.get("amount") ?? "");
  const paymentMethod = String(formData.get("paymentMethod") ?? "");
  const reference = String(formData.get("reference") ?? "");
  try {
    await recordCustomerPayment(await requireTenantContext(), { customerId, paymentNumber, amount, paymentMethod, reference, allocations: [{ invoiceId, amount }] });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/receivables?error=forbidden");
    if (error instanceof Error && /payment number.*use/i.test(error.message)) redirect("/workspace/finance/receivables?error=duplicate");
    if (error instanceof Error && /invoice|payment|allocation|amount|customer|currency/i.test(error.message)) redirect("/workspace/finance/receivables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/receivables");
  revalidatePath("/workspace/sales");
  redirect("/workspace/finance/receivables?recorded=1");
}

export async function allocateCustomerPaymentAction(formData: FormData): Promise<void> {
  const paymentId = String(formData.get("paymentId") ?? "").trim();
  const applicationId = String(formData.get("applicationId") ?? "").trim();
  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  const amount = String(formData.get("amount") ?? "");
  try {
    await allocateCustomerPayment(await requireTenantContext(), {
      paymentId,
      applicationId,
      allocations: [{ invoiceId, amount }],
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/receivables?error=forbidden");
    if (error instanceof Error && /receipt|invoice|allocation|amount|currency/i.test(error.message)) {
      redirect("/workspace/finance/receivables?error=allocation");
    }
    throw error;
  }
  revalidatePath("/workspace/finance/receivables");
  revalidatePath("/workspace/sales");
  redirect("/workspace/finance/receivables?allocated=1");
}
