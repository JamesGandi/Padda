"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createExpenseDraft, submitExpenseForApproval } from "@/modules/finance/expenses";

export async function createExpenseDraftAction(formData: FormData): Promise<void> {
  try {
    await createExpenseDraft(await requireTenantContext(), {
      expenseNumber: String(formData.get("expenseNumber") ?? ""),
      category: String(formData.get("category") ?? ""),
      merchant: String(formData.get("merchant") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      currency: String(formData.get("currency") ?? "NGN"),
      expenseDate: String(formData.get("expenseDate") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /already exists|unique/i.test(error.message)) redirect("/workspace/finance/expenses?error=duplicate");
    if (error instanceof Error && /expense|category|description|merchant|currency|date|amount|number/i.test(error.message)) redirect("/workspace/finance/expenses?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  redirect("/workspace/finance/expenses?created=1");
}

export async function submitExpenseForApprovalAction(formData: FormData): Promise<void> {
  try {
    await submitExpenseForApproval(await requireTenantContext(), String(formData.get("expenseId") ?? ""));
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /workflow|draft|expense|approval/i.test(error.message)) redirect("/workspace/finance/expenses?error=submit");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  revalidatePath("/workspace/approvals");
  redirect("/workspace/finance/expenses?submitted=1");
}
