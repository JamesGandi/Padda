import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { postOperationalJournal } from "./general-ledger";

function amount(value: string, allowZero = false) {
  let parsed: Prisma.Decimal;
  try { parsed = new Prisma.Decimal(value); } catch { throw new Error("Amount must be numeric."); }
  if (!parsed.isFinite() || (allowZero ? parsed.lt(0) : parsed.lte(0)) || parsed.decimalPlaces() > 4) throw new Error("Amount must be valid with at most four decimal places.");
  return parsed;
}

export type CreateBankAccountInput = {
  accountId: string;
  name: string;
  bankName: string;
  accountNumberLast4: string;
  currency: string;
  openingBalance?: string;
  openingBalanceDate?: string;
  openingBalanceOffsetAccountId?: string;
};

export async function createBankAccount(tenant: TenantContext, input: CreateBankAccountInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const name = input.name.trim();
  const bankName = input.bankName.trim();
  const accountNumberLast4 = input.accountNumberLast4.trim();
  const currency = input.currency.trim().toUpperCase();
  if (!name || name.length > 100 || !bankName || bankName.length > 100 || !/^\d{4}$/.test(accountNumberLast4) || !/^[A-Z]{3}$/.test(currency)) throw new Error("Enter a valid bank name, account name, final four account digits and ISO currency.");
  const openingBalance = amount(input.openingBalance ?? "0", true);
  const openingBalanceDateText = input.openingBalanceDate?.trim() ?? "";
  let openingBalanceDate: Date | null = null;
  if (!openingBalance.isZero()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingBalanceDateText)) throw new Error("A non-zero opening balance requires a valid posting date.");
    openingBalanceDate = new Date(openingBalanceDateText + "T00:00:00.000Z");
    if (!Number.isFinite(openingBalanceDate.getTime()) || openingBalanceDate.toISOString().slice(0, 10) !== openingBalanceDateText) throw new Error("Opening balance posting date must be a real calendar date.");
    if (!input.openingBalanceOffsetAccountId?.trim()) throw new Error("Select an explicit offset account for the opening balance.");
    if (input.openingBalanceOffsetAccountId.trim() === input.accountId) throw new Error("The opening balance offset account must differ from the bank asset account.");
  }
  return prisma.$transaction(async (tx) => {
    const account = await tx.chartOfAccount.findFirst({ where: { id: input.accountId, organizationId: tenant.organizationId, isActive: true, type: "ASSET" } });
    if (!account) throw new Error("Select an active asset ledger account.");
    let offsetAccount: { id: string; code: string; type: string } | null = null;
    if (!openingBalance.isZero()) {
      offsetAccount = await tx.chartOfAccount.findFirst({ where: { id: input.openingBalanceOffsetAccountId!.trim(), organizationId: tenant.organizationId, isActive: true }, select: { id: true, code: true, type: true } });
      if (!offsetAccount) throw new Error("Select an active offset account from this organization.");
      if (offsetAccount.type === "REVENUE" || offsetAccount.type === "EXPENSE") throw new Error("Opening balance offsets must use a balance-sheet account, not revenue or expense.");
      if (offsetAccount.id === account.id) throw new Error("The opening balance offset account must differ from the bank asset account.");
    }
    const existingBankLink = await tx.bankAccount.findFirst({ where: { organizationId: tenant.organizationId, accountId: account.id }, select: { id: true } });
    if (existingBankLink) throw new Error("Each bank account must have its own dedicated GL asset account. This asset account is already linked to another bank account.");
    const bankAccount = await tx.bankAccount.create({ data: { organizationId: tenant.organizationId, accountId: account.id, name, bankName, accountNumberLast4, currency, openingBalance } });
    if (!openingBalance.isZero() && openingBalanceDate && offsetAccount) {
      await postOperationalJournal(tx, tenant, {
        journalNumber: "BANK-OPEN-" + bankAccount.id,
        sourceType: "BANK_ACCOUNT_OPENING",
        sourceId: bankAccount.id,
        description: "Opening balance for " + name,
        postingDate: openingBalanceDate,
        currency,
        lines: [
          { accountCode: account.code, debit: openingBalance, description: "Bank opening balance" },
          { accountCode: offsetAccount.code, credit: openingBalance, description: "Opening balance offset" },
        ],
      });
    }
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.bank_account.created", entityType: "BankAccount", entityId: bankAccount.id, metadata: { name, bankName, accountNumberLast4, currency, ledgerAccountCode: account.code, openingBalance: openingBalance.toString(), openingBalanceDate: openingBalanceDate?.toISOString() ?? null, offsetAccountCode: offsetAccount?.code ?? null } } });
    return bankAccount;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new Error("Bank account setup conflicted with another finance update. Refresh and retry.");
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error("This GL asset account is already linked to another bank account.");
    }
    throw error;
  });
}

export type ImportBankTransactionInput = {
  transactionDate: string;
  description: string;
  reference?: string;
  amount: string;
  currency: string;
  direction: "DEBIT" | "CREDIT";
};

export async function importBankTransactions(tenant: TenantContext, bankAccountId: string, rows: ImportBankTransactionInput[]) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) throw new Error("Import between 1 and 500 statement rows at a time.");
  const bankAccount = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, organizationId: tenant.organizationId, isActive: true } });
  if (!bankAccount) throw new Error("Active bank account not found.");
  const normalized = rows.map((row) => {
    const dateText = row.transactionDate.trim();
    const transactionDate = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? new Date(dateText + "T00:00:00.000Z") : new Date(Number.NaN);
    if (!Number.isFinite(transactionDate.getTime()) || transactionDate.toISOString().slice(0, 10) !== dateText) throw new Error("Statement transaction date must be a real calendar date in YYYY-MM-DD format.");
    const description = row.description.trim();
    const direction = row.direction;
    const currency = row.currency.trim().toUpperCase();
    if (!Number.isFinite(transactionDate.getTime()) || !description || description.length > 500 || !["DEBIT", "CREDIT"].includes(direction) || currency !== bankAccount.currency) throw new Error("A statement row has invalid date, description, direction or currency.");
    return { organizationId: tenant.organizationId, bankAccountId, transactionDate, description, reference: row.reference?.trim() || null, amount: amount(row.amount), currency, direction };
  });
  // Check each statement date independently. A min/max batch range would
  // incorrectly reject rows on either side of an unrelated reconciliation
  // period even when no imported row falls inside that period.
  try {
    return await prisma.$transaction(async (tx) => {
      const existingSession = await tx.bankReconciliation.findFirst({
        where: {
          organizationId: tenant.organizationId,
          bankAccountId,
          OR: normalized.map((row) => ({
            periodStart: { lte: row.transactionDate },
            periodEnd: { gte: row.transactionDate },
          })),
        },
        select: { id: true },
      });
      if (existingSession) throw new Error("Statement rows overlap an existing reconciliation session. Import before creating a session.");
      const result = await tx.bankTransaction.createMany({ data: normalized, skipDuplicates: true });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.bank_statement.imported",
          entityType: "BankAccount",
          entityId: bankAccount.id,
          metadata: { imported: result.count, submitted: rows.length },
        },
      });
      return { imported: result.count, skipped: rows.length - result.count };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new Error("Statement import conflicted with a reconciliation update. Refresh and retry.");
    }
    throw error;
  }
}

export async function listBankAccounts(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.bankAccount.findMany({ where: { organizationId: tenant.organizationId }, include: { ledgerAccount: { select: { code: true, name: true } }, _count: { select: { transactions: true } } }, orderBy: [{ isActive: "desc" }, { bankName: "asc" }] });
}

export async function listBankTransactions(tenant: TenantContext, bankAccountId: string) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const account = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, organizationId: tenant.organizationId } });
  if (!account) throw new Error("Bank account not found.");
  return prisma.bankTransaction.findMany({ where: { organizationId: tenant.organizationId, bankAccountId }, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }] });
}
