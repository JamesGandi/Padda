"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createAccountingPeriod, closeAccountingPeriod, reopenAccountingPeriod, generateFiscalYearPeriods } from "@/modules/finance/accounting-periods";

export async function createAccountingPeriodAction(formData: FormData): Promise<void> {
  try {
    await createAccountingPeriod(await requireTenantContext(), {
      name: String(formData.get("name") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /period|date|overlap|calendar/i.test(error.message)) redirect("/workspace/finance/periods?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  redirect("/workspace/finance/periods?created=1");
}

export async function closeAccountingPeriodAction(formData: FormData): Promise<void> {
  try { await closeAccountingPeriod(await requireTenantContext(), String(formData.get("periodId") ?? "")); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /period|draft|changed/i.test(error.message)) redirect("/workspace/finance/periods?error=close");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/periods?closed=1");
}

export async function reopenAccountingPeriodAction(formData: FormData): Promise<void> {
  try { await reopenAccountingPeriod(await requireTenantContext(), String(formData.get("periodId") ?? "")); }
  catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /period|changed/i.test(error.message)) redirect("/workspace/finance/periods?error=reopen");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/periods?reopened=1");
}

export async function generateFiscalYearPeriodsAction(formData: FormData): Promise<void> {
  try {
    await generateFiscalYearPeriods(await requireTenantContext(), {
      fiscalYearName: String(formData.get("fiscalYearName") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /fiscal|period|date|overlap|conflict|month/i.test(error.message)) redirect("/workspace/finance/periods?error=fiscal");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  redirect("/workspace/finance/periods?generated=1");
}

export async function createFiscalYearClosingDraftAction(formData: FormData): Promise<void> {
  const { createFiscalYearClosingDraft } = await import("@/modules/finance/fiscal-year-closing");
  try {
    await createFiscalYearClosingDraft(await requireTenantContext(), {
      fiscalYearId: String(formData.get("fiscalYearId") ?? ""),
      journalNumber: String(formData.get("journalNumber") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /fiscal|closing|approval|journal|ready|conflict/i.test(error.message)) redirect("/workspace/finance/periods?error=closing");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  revalidatePath("/workspace/approvals");
  redirect("/workspace/finance/periods?closingDraft=1");
}

export async function requestFiscalYearReopeningAction(formData: FormData): Promise<void> {
  const { requestFiscalYearReopening } = await import("@/modules/finance/fiscal-year-reopening");
  try {
    await requestFiscalYearReopening(await requireTenantContext(), {
      fiscalYearId: String(formData.get("fiscalYearId") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/periods?error=forbidden");
    if (error instanceof Error && /fiscal|closing|reopen|approval|reason|pending|reversed/i.test(error.message)) redirect("/workspace/finance/periods?error=reopen-fiscal");
    throw error;
  }
  revalidatePath("/workspace/finance/periods");
  revalidatePath("/workspace/approvals");
  redirect("/workspace/finance/periods?reopeningRequested=1");
}
