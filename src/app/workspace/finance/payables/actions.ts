"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createSupplierBillDraft, createWithholdingRemittance, issueSupplierBill, issueWithholdingCertificate, recordSupplierPayment } from "@/modules/finance/accounts-payable";

export async function createSupplierBillDraftAction(formData: FormData): Promise<void> {
  try {
    await createSupplierBillDraft(await requireTenantContext(), {
      supplierId: String(formData.get("supplierId") ?? ""),
      billNumber: String(formData.get("billNumber") ?? ""),
      supplierReference: String(formData.get("supplierReference") ?? ""),
      currency: String(formData.get("currency") ?? ""),
      issueDate: String(formData.get("issueDate") ?? ""),
      dueDate: String(formData.get("dueDate") ?? "") || undefined,
      taxTotal: "0",
      lines: [{ receiptLineId: String(formData.get("receiptLineId") ?? ""), quantity: String(formData.get("quantity") ?? ""), taxCodeId: String(formData.get("taxCodeId") ?? "") || undefined }],
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/payables?error=forbidden");
    if (error instanceof Error && /already exists|unique/i.test(error.message)) redirect("/workspace/finance/payables?error=duplicate");
    if (error instanceof Error && /supplier|receipt|quantity|currency|amount|bill|date|tax code|tax rate|withholding/i.test(error.message)) redirect("/workspace/finance/payables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/payables");
  redirect("/workspace/finance/payables?created=1");
}

export async function issueSupplierBillAction(formData: FormData): Promise<void> {
  const billId = String(formData.get("billId") ?? "");
  try { await issueSupplierBill(await requireTenantContext(), billId); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/payables?error=forbidden");
    if (error instanceof Error && /draft|account|mapping|journal|supplier bill/i.test(error.message)) redirect("/workspace/finance/payables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/payables");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/payables?issued=1");
}

export async function recordSupplierPaymentAction(formData: FormData): Promise<void> {
  try {
    await recordSupplierPayment(await requireTenantContext(), {
      supplierId: String(formData.get("supplierId") ?? ""),
      paymentNumber: String(formData.get("paymentNumber") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      currency: String(formData.get("currency") ?? "NGN"),
      paymentMethod: String(formData.get("paymentMethod") ?? ""),
      reference: String(formData.get("reference") ?? "") || undefined,
      paidAt: String(formData.get("paidAt") ?? ""),
      withholdingTaxCodeId: String(formData.get("withholdingTaxCodeId") ?? "") || undefined,
      allocations: String(formData.get("billId") ?? "") ? [{ billId: String(formData.get("billId")), amount: String(formData.get("allocationAmount") ?? "") }] : [],
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/payables?error=forbidden");
    if (error instanceof Error && /already exists|unique/i.test(error.message)) redirect("/workspace/finance/payables?error=duplicate");
    if (error instanceof Error && /supplier|bill|allocation|currency|amount|payment|date|outstanding|withholding|tax code|tax rate/i.test(error.message)) redirect("/workspace/finance/payables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/payables");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/payables?paid=1");
}

export async function createWithholdingRemittanceAction(formData: FormData): Promise<void> {
  try {
    await createWithholdingRemittance(await requireTenantContext(), {
      remittanceNumber: String(formData.get("remittanceNumber") ?? ""),
      authority: String(formData.get("authority") ?? ""),
      currency: String(formData.get("currency") ?? "NGN"),
      paidAt: String(formData.get("paidAt") ?? ""),
      reference: String(formData.get("reference") ?? "") || undefined,
      allocations: [{ supplierPaymentId: String(formData.get("supplierPaymentId") ?? ""), amount: String(formData.get("allocationAmount") ?? "") }],
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/payables?error=forbidden");
    if (error instanceof Error && /already exists|unique/i.test(error.message)) redirect("/workspace/finance/payables?error=duplicate");
    if (error instanceof Error && /remittance|withholding|payment|allocation|currency|amount|authority|date|outstanding/i.test(error.message)) redirect("/workspace/finance/payables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/payables");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/payables?remitted=1");
}

export async function issueWithholdingCertificateAction(formData: FormData): Promise<void> {
  try {
    await issueWithholdingCertificate(await requireTenantContext(), {
      supplierPaymentId: String(formData.get("supplierPaymentId") ?? ""),
      certificateNumber: String(formData.get("certificateNumber") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/payables?error=forbidden");
    if (error instanceof Error && /already exists|unique/i.test(error.message)) redirect("/workspace/finance/payables?error=duplicate");
    if (error instanceof Error && /certificate|withholding|payment/i.test(error.message)) redirect("/workspace/finance/payables?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/payables");
  redirect("/workspace/finance/payables?certified=1");
}
