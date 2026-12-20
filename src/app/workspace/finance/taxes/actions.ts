"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { addTaxRate, createTaxCode } from "@/modules/finance/tax-management";

export async function createTaxCodeAction(formData: FormData): Promise<void> {
  try {
    await createTaxCode(await requireTenantContext(), {
      code: String(formData.get("code") ?? ""),
      name: String(formData.get("name") ?? ""),
      jurisdiction: String(formData.get("jurisdiction") ?? ""),
      taxType: String(formData.get("taxType") ?? "OTHER") as "VAT" | "GST" | "SALES_TAX" | "WITHHOLDING" | "OTHER",
      isRecoverable: formData.get("isRecoverable") === "on",
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/taxes?error=forbidden");
    if (error instanceof Error && /tax|code|name|jurisdiction|already exists/i.test(error.message)) redirect("/workspace/finance/taxes?error=code");
    throw error;
  }
  revalidatePath("/workspace/finance/taxes");
  redirect("/workspace/finance/taxes?created=1");
}

export async function addTaxRateAction(formData: FormData): Promise<void> {
  try {
    await addTaxRate(await requireTenantContext(), {
      taxCodeId: String(formData.get("taxCodeId") ?? ""),
      rate: String(formData.get("rate") ?? ""),
      effectiveFrom: String(formData.get("effectiveFrom") ?? ""),
      effectiveTo: String(formData.get("effectiveTo") ?? "") || undefined,
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/taxes?error=forbidden");
    if (error instanceof Error && /tax|rate|effective|date|overlap/i.test(error.message)) redirect("/workspace/finance/taxes?error=rate");
    throw error;
  }
  revalidatePath("/workspace/finance/taxes");
  redirect("/workspace/finance/taxes?rateAdded=1");
}
