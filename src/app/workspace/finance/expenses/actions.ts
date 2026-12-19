"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createExpenseDraft, submitExpenseForApproval, recordExpenseReimbursement, cancelExpenseDraft, attachExpenseDocument, detachExpenseDocument } from "@/modules/finance/expenses";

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


export async function recordExpenseReimbursementAction(formData: FormData): Promise<void> {
  try {
    await recordExpenseReimbursement(await requireTenantContext(), String(formData.get("expenseId") ?? ""), {
      paymentNumber: String(formData.get("paymentNumber") ?? ""),
      paymentMethod: String(formData.get("paymentMethod") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      reference: String(formData.get("reference") ?? ""),
      paidAt: String(formData.get("paidAt") ?? "") || undefined,
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /already been reimbursed|payment number/i.test(error.message)) redirect("/workspace/finance/expenses?error=duplicate");
    if (error instanceof Error && /expense|payment|reference|date|reimbursement|account/i.test(error.message)) redirect("/workspace/finance/expenses?error=reimburse");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/expenses?payment=1");
}


export async function cancelExpenseDraftAction(formData: FormData): Promise<void> {
  try {
    await cancelExpenseDraft(await requireTenantContext(), String(formData.get("expenseId") ?? ""));
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /expense|draft|ID/i.test(error.message)) redirect("/workspace/finance/expenses?error=cancel");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  redirect("/workspace/finance/expenses?cancelled=1");
}


export async function attachExpenseDocumentAction(formData: FormData): Promise<void> {
  try {
    await attachExpenseDocument(await requireTenantContext(), String(formData.get("expenseId") ?? ""), String(formData.get("documentId") ?? ""));
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /document|expense|attachment/i.test(error.message)) redirect("/workspace/finance/expenses?error=attachment");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  redirect("/workspace/finance/expenses?attached=1");
}

export async function detachExpenseDocumentAction(formData: FormData): Promise<void> {
  try {
    await detachExpenseDocument(await requireTenantContext(), String(formData.get("expenseId") ?? ""), String(formData.get("documentId") ?? ""));
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/expenses?error=forbidden");
    if (error instanceof Error && /document|expense|attachment/i.test(error.message)) redirect("/workspace/finance/expenses?error=attachment");
    throw error;
  }
  revalidatePath("/workspace/finance/expenses");
  redirect("/workspace/finance/expenses?detached=1");
}
