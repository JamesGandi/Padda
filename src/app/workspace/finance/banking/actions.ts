"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { createBankAccount, importBankTransactions } from "@/modules/finance/bank-management";
import { matchBankTransactionToLedgerLine, createBankReconciliation, completeBankReconciliation } from "@/modules/finance/bank-reconciliation";

export async function createBankAccountAction(formData: FormData): Promise<void> {
  try {
    await createBankAccount(await requireTenantContext(), {
      name: String(formData.get("name") ?? ""),
      bankName: String(formData.get("bankName") ?? ""),
      accountNumberLast4: String(formData.get("accountNumberLast4") ?? ""),
      currency: String(formData.get("currency") ?? "NGN"),
      accountId: String(formData.get("accountId") ?? ""),
      openingBalance: String(formData.get("openingBalance") ?? "0"),
      openingBalanceDate: String(formData.get("openingBalanceDate") ?? ""),
      openingBalanceOffsetAccountId: String(formData.get("openingBalanceOffsetAccountId") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/banking?error=forbidden");
    if (error instanceof Error && /valid|select|amount|opening balance/i.test(error.message)) redirect("/workspace/finance/banking?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/banking");
  redirect("/workspace/finance/banking?created=1");
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === "\"") {
      if (quoted && line[index + 1] === "\"") {
        value += "\"";
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      fields.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("Statement CSV contains an unclosed quoted field.");
  fields.push(value.trim());
  return fields;
}

export async function importBankStatementAction(formData: FormData): Promise<void> {
  const bankAccountId = String(formData.get("bankAccountId") ?? "");
  const raw = String(formData.get("statementCsv") ?? "");
  try {
    const rows = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const fields = parseCsvLine(line);
      if (fields.length !== 6) throw new Error("Each CSV row must contain date,description,reference,amount,currency,direction.");
      const [transactionDate, description, reference, amount, currency, direction] = fields;
      if (direction !== "DEBIT" && direction !== "CREDIT") throw new Error("Direction must be DEBIT or CREDIT.");
      return { transactionDate, description, reference, amount, currency, direction: direction as "DEBIT" | "CREDIT" };
    });
    await importBankTransactions(await requireTenantContext(), bankAccountId, rows);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/banking?error=forbidden");
    if (error instanceof Error && /statement|valid|amount|bank account|currency|date|description|direction/i.test(error.message)) redirect("/workspace/finance/banking?error=invalid");
    throw error;
  }
  revalidatePath("/workspace/finance/banking");
  redirect("/workspace/finance/banking?imported=1");
}

export async function matchBankTransactionAction(formData: FormData): Promise<void> {
  const bankTransactionId = String(formData.get("bankTransactionId") ?? "");
  const journalEntryLineId = String(formData.get("journalEntryLineId") ?? "");
  try {
    if (!bankTransactionId || !journalEntryLineId) throw new Error("Select a ledger match.");
    await matchBankTransactionToLedgerLine(await requireTenantContext(), bankTransactionId, journalEntryLineId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/banking?error=forbidden");
    if (error instanceof Error && /not found|already|does not match|select|changed|conflicted/i.test(error.message)) redirect("/workspace/finance/banking?error=match");
    throw error;
  }
  revalidatePath("/workspace/finance/banking");
  redirect("/workspace/finance/banking?matched=1");
}

export async function createBankReconciliationAction(formData: FormData): Promise<void> {
  try {
    await createBankReconciliation(await requireTenantContext(), {
      bankAccountId: String(formData.get("bankAccountId") ?? ""),
      periodStart: String(formData.get("periodStart") ?? ""),
      periodEnd: String(formData.get("periodEnd") ?? ""),
      openingBalance: String(formData.get("openingBalance") ?? ""),
      closingBalance: String(formData.get("closingBalance") ?? ""),
    });
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/banking?error=forbidden");
    if (error instanceof Error && /valid|active bank|already belong|statement rows/i.test(error.message)) redirect("/workspace/finance/banking?error=reconciliation");
    throw error;
  }
  revalidatePath("/workspace/finance/banking");
  redirect("/workspace/finance/banking?reconciliationCreated=1");
}

export async function completeBankReconciliationAction(formData: FormData): Promise<void> {
  try {
    await completeBankReconciliation(await requireTenantContext(), String(formData.get("reconciliationId") ?? ""));
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/banking?error=forbidden");
    if (error instanceof Error && /not found|already completed|must be matched|posted bank-ledger entries|closing balance|changed/i.test(error.message)) redirect("/workspace/finance/banking?error=reconciliation");
    throw error;
  }
  revalidatePath("/workspace/finance/banking");
  redirect("/workspace/finance/banking?reconciliationCompleted=1");
}
