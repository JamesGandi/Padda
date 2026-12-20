"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createJournalEntry, postJournalEntry, reverseJournalEntry, seedStarterChartOfAccounts, setLedgerAccountMapping } from "@/modules/finance/general-ledger";

export async function seedStarterChartAction(): Promise<void> {
  try { await seedStarterChartOfAccounts(await requireTenantContext()); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden"); throw error; }
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/ledger?seeded=1");
}

export async function createJournalDraftAction(formData: FormData): Promise<void> {
  const journalNumber = String(formData.get("journalNumber") ?? "");
  const postingDate = String(formData.get("postingDate") ?? "");
  const description = String(formData.get("description") ?? "");
  const debitAccountId = String(formData.get("debitAccountId") ?? "");
  const creditAccountId = String(formData.get("creditAccountId") ?? "");
  const amount = String(formData.get("amount") ?? "");
  try { await createJournalEntry(await requireTenantContext(), { journalNumber, postingDate, description, currency: String(formData.get("currency") ?? "NGN"), lines: [{ accountId: debitAccountId, debit: amount }, { accountId: creditAccountId, credit: amount }] }); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden"); if (error instanceof Error && /already in use/i.test(error.message)) redirect("/workspace/finance/ledger?error=duplicate"); if (error instanceof Error && /account|amount|journal|date|currency/i.test(error.message)) redirect("/workspace/finance/ledger?error=invalid"); throw error; }
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/ledger?drafted=1");
}

export async function postJournalDraftAction(formData: FormData): Promise<void> {
  const journalEntryId = String(formData.get("journalEntryId") ?? "");
  try { await postJournalEntry(await requireTenantContext(), journalEntryId); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden"); if (error instanceof Error && /not balanced|Only draft|not found/i.test(error.message)) redirect("/workspace/finance/ledger?error=post"); throw error; }
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/ledger?posted=1");
}

export async function saveLedgerAccountMappingAction(formData: FormData): Promise<void> {
  const key = String(formData.get("mappingKey") ?? "");
  const accountId = String(formData.get("accountId") ?? "");
  try { await setLedgerAccountMapping(await requireTenantContext(), key, accountId); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden"); if (error instanceof Error && /mapping|account|type/i.test(error.message)) redirect("/workspace/finance/ledger?error=mapping"); throw error; }
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/ledger?mapped=1");
}

export async function reverseJournalAction(formData: FormData): Promise<void> {
  const journalEntryId = String(formData.get("journalEntryId") ?? "");
  const reversalNumber = String(formData.get("reversalNumber") ?? "");
  const postingDateValue = String(formData.get("postingDate") ?? "");
  try {
    const postingDate = new Date(postingDateValue + "T12:00:00.000Z");
    if (!postingDateValue || !Number.isFinite(postingDate.getTime())) throw new Error("Reversal posting date is invalid.");
    await reverseJournalEntry(await requireTenantContext(), journalEntryId, reversalNumber, postingDate);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden");
    if (error instanceof Error && /revers|journal|fiscal year|approved|posting date|period/i.test(error.message)) redirect("/workspace/finance/ledger?error=reversal");
    throw error;
  }
  revalidatePath("/workspace/finance/ledger");
  revalidatePath("/workspace/finance/periods");
  redirect("/workspace/finance/ledger?reversed=1");
}
