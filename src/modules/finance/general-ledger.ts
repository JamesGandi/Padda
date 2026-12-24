import { Prisma, AccountType, JournalEntryStatus, FiscalYearStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { assertPostingDateInOpenPeriod } from "./accounting-periods";

export type CreateAccountInput = { code: string; name: string; type: AccountType; description?: string; parentId?: string; isControl?: boolean };
export type JournalLineInput = { accountId: string; debit?: string; credit?: string; description?: string };
export type CreateJournalInput = { journalNumber: string; postingDate: string; description: string; currency?: string; sourceType?: string; sourceId?: string; lines: JournalLineInput[] };

function amount(value: string | undefined, label: string): Prisma.Decimal {
  let result: Prisma.Decimal;
  try { result = new Prisma.Decimal(value ?? "0"); } catch { throw new Error(label + " must be a valid amount."); }
  if (!result.isFinite() || result.lt(0) || result.decimalPlaces() > 4) throw new Error(label + " must be non-negative with no more than four decimal places.");
  return result;
}

function normalizedLines(lines: JournalLineInput[]) {
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 200) throw new Error("A journal must contain between 2 and 200 lines.");
  return lines.map((line, index) => {
    const debit = amount(line.debit, "Debit");
    const credit = amount(line.credit, "Credit");
    if (debit.isZero() === credit.isZero()) throw new Error("Each journal line must contain either a debit or a credit, but not both.");
    return { accountId: line.accountId.trim(), lineNumber: index + 1, debit, credit, description: line.description?.trim() || null };
  });
}

function assertBalanced(lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  const debit = lines.reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0));
  const credit = lines.reduce((sum, line) => sum.plus(line.credit), new Prisma.Decimal(0));
  if (!debit.gt(0) || !debit.equals(credit)) throw new Error("Journal is not balanced: total debits must equal total credits and be greater than zero.");
  return { debit, credit };
}

export async function createLedgerAccount(tenant: TenantContext, input: CreateAccountInput) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,19}$/.test(code)) throw new Error("Account code must be 2–20 letters, numbers, dots, underscores, or hyphens.");
  if (name.length < 2 || name.length > 120) throw new Error("Account name must be between 2 and 120 characters.");
  if (input.parentId === "") throw new Error("Parent account is invalid.");
  try {
    return await prisma.$transaction(async (tx) => {
      if (input.parentId) {
        const parent = await tx.chartOfAccount.findFirst({ where: { id: input.parentId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } });
        if (!parent) throw new Error("Parent account not found in this organization.");
      }
      const account = await tx.chartOfAccount.create({ data: { organizationId: tenant.organizationId, code, name, type: input.type, description: input.description?.trim() || null, parentId: input.parentId || null, isControl: Boolean(input.isControl) } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.account_created", entityType: "ChartOfAccount", entityId: account.id, metadata: { code, type: input.type, parentId: input.parentId || null } } });
      return account;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("An account with this code already exists.");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new Error("Account creation conflicted with another update. Please retry.");
    throw error;
  }
}

export async function listLedgerAccounts(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.chartOfAccount.findMany({ where: { organizationId: tenant.organizationId }, orderBy: [{ code: "asc" }], take: 1000 });
}

export async function createJournalEntry(tenant: TenantContext, input: CreateJournalInput) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const journalNumber = input.journalNumber.trim().toUpperCase();
  const description = input.description.trim();
  const requestedCurrency = input.currency?.trim().toUpperCase();
  const postingDate = new Date(input.postingDate);
  if (!journalNumber || journalNumber.length > 64) throw new Error("Journal number must contain between 1 and 64 characters.");
  if (!description || description.length > 500) throw new Error("Journal description must contain between 1 and 500 characters.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.postingDate) || !Number.isFinite(postingDate.getTime()) || postingDate.toISOString().slice(0, 10) !== input.postingDate) throw new Error("Posting date must be a valid calendar date in YYYY-MM-DD format.");
  if (requestedCurrency && !/^[A-Z]{3}$/.test(requestedCurrency)) throw new Error("Currency must be a three-letter ISO currency code.");
  const sourceType = input.sourceType?.trim() || null;
  const sourceId = input.sourceId?.trim() || null;
  if (Boolean(sourceType) !== Boolean(sourceId)) throw new Error("Source type and source ID must be supplied together.");
  const lines = normalizedLines(input.lines);
  const accountIds = [...new Set(lines.map((line) => line.accountId))];
  try {
    return await prisma.$transaction(async (tx) => {
      const [organization, accounts] = await Promise.all([
        tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
        tx.chartOfAccount.findMany({ where: { organizationId: tenant.organizationId, id: { in: accountIds }, isActive: true }, select: { id: true } }),
      ]);
      if (!organization) throw new Error("Organization not found.");
      const currency = requestedCurrency ?? organization.currency.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Organization base currency must be a three-letter ISO currency code.");
      if (accounts.length !== accountIds.length) throw new Error("Every journal account must be active and belong to this organization.");
      const entry = await tx.journalEntry.create({ data: { organizationId: tenant.organizationId, journalNumber, sourceType, sourceId, description, postingDate, currency, createdByUserId: tenant.userId, lines: { create: lines.map((line) => ({ accountId: line.accountId, lineNumber: line.lineNumber, debit: line.debit, credit: line.credit, description: line.description })) } }, include: { lines: { include: { account: true }, orderBy: { lineNumber: "asc" } } } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.journal_draft_created", entityType: "JournalEntry", entityId: entry.id, metadata: { journalNumber, currency, lineCount: lines.length, sourceType, sourceId } } });
      return entry;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Journal number or source reference is already in use.");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new Error("Journal creation conflicted with another update. Please retry.");
    throw error;
  }
}

export async function postJournalEntry(tenant: TenantContext, journalEntryId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findFirst({ where: { id: journalEntryId, organizationId: tenant.organizationId }, include: { lines: true } });
    if (!entry) throw new Error("Journal entry not found.");
    if (entry.status !== JournalEntryStatus.DRAFT) throw new Error("Only draft journals can be posted.");
    assertBalanced(entry.lines);
    const accountIds = [...new Set(entry.lines.map((line) => line.accountId))];
    const activeAccounts = await tx.chartOfAccount.findMany({
      where: { organizationId: tenant.organizationId, id: { in: accountIds }, isActive: true },
      select: { id: true },
    });
    if (activeAccounts.length !== accountIds.length) {
      throw new Error("Every journal account must still be active and belong to this organization at posting time.");
    }
    let closingFiscalYear: { id: string; name: string } | null = null;
    if (entry.sourceType === "FISCAL_YEAR_CLOSE") {
      const fiscalYear = await tx.fiscalYear.findFirst({
        where: { organizationId: tenant.organizationId, status: FiscalYearStatus.CLOSING, closingJournalEntryId: entry.id },
        select: { id: true, name: true },
      });
      if (!fiscalYear) throw new Error("This journal is not the active closing draft for a fiscal year.");
      const approval = await tx.approvalRequest.findFirst({
        where: { organizationId: tenant.organizationId, subjectType: "FISCAL_YEAR_CLOSE", subjectId: fiscalYear.id, status: "APPROVED" },
        select: { id: true },
      });
      if (!approval) throw new Error("The fiscal-year closing journal must receive final workflow approval before posting.");
      closingFiscalYear = fiscalYear;
    } else {
      await assertPostingDateInOpenPeriod(tx, tenant.organizationId, entry.postingDate);
    }
    const result = await tx.journalEntry.updateMany({ where: { id: entry.id, organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT }, data: { status: JournalEntryStatus.POSTED, postedAt: new Date() } });
    if (result.count !== 1) throw new Error("Journal was changed by another request. Refresh and retry.");
    if (closingFiscalYear) {
      const closed = await tx.fiscalYear.updateMany({
        where: { id: closingFiscalYear.id, organizationId: tenant.organizationId, status: FiscalYearStatus.CLOSING, closingJournalEntryId: entry.id },
        data: { status: FiscalYearStatus.CLOSED, closedAt: new Date(), closedByUserId: tenant.userId },
      });
      if (closed.count !== 1) throw new Error("Fiscal year closing state changed while posting. Refresh and retry.");
      await tx.auditEvent.create({
        data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.fiscal_year.closed", entityType: "FiscalYear", entityId: closingFiscalYear.id, metadata: { journalEntryId: entry.id, journalNumber: entry.journalNumber } },
      });
    }
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.journal_posted", entityType: "JournalEntry", entityId: entry.id, metadata: { journalNumber: entry.journalNumber, currency: entry.currency, totals: assertBalanced(entry.lines).debit.toString() } } });
    return tx.journalEntry.findFirstOrThrow({ where: { id: entry.id, organizationId: tenant.organizationId }, include: { lines: { include: { account: true }, orderBy: { lineNumber: "asc" } } } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reverseJournalEntry(tenant: TenantContext, journalEntryId: string, reversalNumber: string, postingDate = new Date()) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const number = reversalNumber.trim().toUpperCase();
  if (!number || number.length > 64) throw new Error("Reversal journal number must contain between 1 and 64 characters.");
  if (!Number.isFinite(postingDate.getTime())) throw new Error("Reversal posting date is invalid.");
  try {
    return await prisma.$transaction(async (tx) => {
      const original = await tx.journalEntry.findFirst({ where: { id: journalEntryId, organizationId: tenant.organizationId }, include: { lines: true } });
      if (!original) throw new Error("Journal entry not found.");
      if (original.status !== JournalEntryStatus.POSTED) throw new Error("Only posted journals can be reversed.");
      if (await tx.journalEntry.findFirst({ where: { organizationId: tenant.organizationId, reversalOfId: original.id }, select: { id: true } })) throw new Error("This journal has already been reversed.");
      let reopeningFiscalYear: { id: string; name: string; startDate: Date; endDate: Date } | null = null;
      let reopeningApprovalRequestId: string | null = null;
      if (original.sourceType === "FISCAL_YEAR_CLOSE") {
        const fiscalYear = await tx.fiscalYear.findFirst({
          where: { organizationId: tenant.organizationId, status: FiscalYearStatus.CLOSED, closingJournalEntryId: original.id },
          select: { id: true, name: true, startDate: true, endDate: true },
        });
        if (!fiscalYear) throw new Error("This closing journal is not the active close for a closed fiscal year.");
        if (postingDate.getTime() < fiscalYear.startDate.getTime() || postingDate.getTime() > fiscalYear.endDate.getTime()) {
          throw new Error("A fiscal-year closing journal must be reversed inside the fiscal year being reopened.");
        }
        const approval = await tx.approvalRequest.findFirst({
          where: { organizationId: tenant.organizationId, subjectType: "FISCAL_YEAR_REOPEN", subjectId: original.id, status: "APPROVED" },
          select: { id: true },
        });
        if (!approval) throw new Error("An approved fiscal-year reopening request is required before reversing its closing journal.");
        reopeningApprovalRequestId = approval.id;
        reopeningFiscalYear = fiscalYear;
      } else {
        await assertPostingDateInOpenPeriod(tx, tenant.organizationId, postingDate);
      }
      const reversal = await tx.journalEntry.create({ data: { organizationId: tenant.organizationId, journalNumber: number, description: "Reversal: " + original.description, postingDate, currency: original.currency, status: JournalEntryStatus.POSTED, reversalOfId: original.id, createdByUserId: tenant.userId, postedAt: new Date(), lines: { create: original.lines.map((line) => ({ accountId: line.accountId, lineNumber: line.lineNumber, debit: line.credit, credit: line.debit, description: line.description })) } }, include: { lines: { include: { account: true }, orderBy: { lineNumber: "asc" } } } });
      if (reopeningFiscalYear) {
        await tx.accountingPeriod.updateMany({
          where: { organizationId: tenant.organizationId, fiscalYearId: reopeningFiscalYear.id },
          data: { status: "OPEN", closedAt: null, closedByUserId: null },
        });
        const reopened = await tx.fiscalYear.updateMany({
          where: { id: reopeningFiscalYear.id, organizationId: tenant.organizationId, status: FiscalYearStatus.CLOSED, closingJournalEntryId: original.id },
          data: { status: FiscalYearStatus.OPEN, closedAt: null, closedByUserId: null, closingJournalEntryId: null },
        });
        if (reopened.count !== 1) throw new Error("Fiscal year state changed during reopening. Refresh and retry.");
        await tx.auditEvent.create({
          data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.fiscal_year.reopened", entityType: "FiscalYear", entityId: reopeningFiscalYear.id, metadata: { approvalRequestId: reopeningApprovalRequestId, originalClosingJournalId: original.id, reversalEntryId: reversal.id, reversalPostingDate: postingDate.toISOString() } },
        });
      }
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.journal_reversed", entityType: "JournalEntry", entityId: original.id, metadata: { reversalEntryId: reversal.id, reversalNumber: number } } });
      return reversal;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Reversal number is already in use or this journal has already been reversed.");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new Error("Journal reversal conflicted with another update. Please retry.");
    throw error;
  }
}

export async function listJournalEntries(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.journalEntry.findMany({ where: { organizationId: tenant.organizationId }, include: { lines: { include: { account: { select: { id: true, code: true, name: true, type: true } } }, orderBy: { lineNumber: "asc" } }, reversalEntry: { select: { id: true, journalNumber: true } } }, orderBy: [{ postingDate: "desc" }, { journalNumber: "asc" }], take: 200 });
}

const STARTER_ACCOUNTS: Array<{ code: string; name: string; type: AccountType; description: string; isControl?: boolean }> = [
  { code: "1000", name: "Cash and cash equivalents", type: "ASSET", description: "Cash on hand and bank balances.", isControl: true },
  { code: "1100", name: "Accounts receivable", type: "ASSET", description: "Amounts due from customers.", isControl: true },
  { code: "1200", name: "Inventory", type: "ASSET", description: "Inventory held for sale or production.", isControl: true },
  { code: "1300", name: "Input tax recoverable", type: "ASSET", description: "Recoverable indirect taxes, where applicable." },
  { code: "1400", name: "Supplier advances", type: "ASSET", description: "Supplier payments not yet allocated to bills." },
  { code: "2000", name: "Accounts payable", type: "LIABILITY", description: "Amounts owed to suppliers.", isControl: true },
  { code: "2100", name: "Output tax payable", type: "LIABILITY", description: "Indirect taxes payable, where applicable." },
  { code: "2200", name: "Goods received not invoiced", type: "LIABILITY", description: "Supplier goods received pending supplier invoice." },
  { code: "2300", name: "Customer advances and unapplied receipts", type: "LIABILITY", description: "Customer funds received but not yet allocated to invoices." },
  { code: "2500", name: "Withholding tax payable", type: "LIABILITY", description: "Supplier withholding deductions pending remittance to the relevant authority." },
  { code: "3000", name: "Owner capital", type: "EQUITY", description: "Capital introduced by owners." },
  { code: "3100", name: "Retained earnings", type: "EQUITY", description: "Accumulated retained earnings." },
  { code: "3200", name: "Opening balance clearing", type: "EQUITY", description: "Temporary equity clearing account for verified opening balances." },
  { code: "4000", name: "Sales revenue", type: "REVENUE", description: "Revenue from goods and services." },
  { code: "5000", name: "Cost of goods sold", type: "EXPENSE", description: "Cost recognized for inventory dispatched." },
  { code: "4100", name: "Inventory adjustment gains", type: "REVENUE", description: "Gains recognized from physical inventory adjustments." },
  { code: "5100", name: "Inventory adjustment losses", type: "EXPENSE", description: "Losses recognized from physical inventory adjustments." },
  { code: "6000", name: "Operating expenses", type: "EXPENSE", description: "General operating expenditure." },
  { code: "2400", name: "Employee reimbursements payable", type: "LIABILITY", description: "Approved employee expense claims awaiting reimbursement." },
];

export async function seedStarterChartOfAccounts(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const created = [];
    for (const account of STARTER_ACCOUNTS) {
      const existing = await tx.chartOfAccount.findFirst({ where: { organizationId: tenant.organizationId, code: account.code } });
      if (existing) { created.push(existing); continue; }
      created.push(await tx.chartOfAccount.create({ data: { organizationId: tenant.organizationId, ...account } }));
    }
    const defaults: Record<string, string> = { RETAINED_EARNINGS: "3100", SUPPLIER_ADVANCES: "1400", INPUT_TAX_RECOVERABLE: "1300", CASH: "1000", ACCOUNTS_RECEIVABLE: "1100", INVENTORY: "1200", ACCOUNTS_PAYABLE: "2000", OUTPUT_TAX_PAYABLE: "2100", WITHHOLDING_TAX_PAYABLE: "2500", GOODS_RECEIVED_NOT_INVOICED: "2200", CUSTOMER_ADVANCES: "2300", SALES_REVENUE: "4000", COST_OF_GOODS_SOLD: "5000", INVENTORY_ADJUSTMENT_GAIN: "4100", INVENTORY_ADJUSTMENT_LOSS: "5100", INVENTORY_OPENING_BALANCE: "3200", INVENTORY_INTERNAL_USE: "6000", OPERATING_EXPENSE: "6000" };
    for (const [key, code] of Object.entries(defaults)) {
      const account = created.find((item) => item.code === code);
      if (account) await tx.ledgerAccountMapping.upsert({ where: { organizationId_key: { organizationId: tenant.organizationId, key } }, create: { organizationId: tenant.organizationId, key, accountId: account.id }, update: {} });
    }
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.starter_chart_seeded", entityType: "ChartOfAccount", entityId: tenant.organizationId, metadata: { accountCount: created.length } } });
    return created;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getTrialBalance(tenant: TenantContext, asOf?: Date, currency?: string) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  if (asOf && !Number.isFinite(asOf.getTime())) throw new Error("Trial balance date is invalid.");

  // Organization currency, chart of accounts and posted lines must come from
  // one database snapshot so concurrent postings cannot produce mixed totals.
  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { currency: true },
    });
    if (!organization) throw new Error("Organization not found.");
    const normalizedCurrency = (currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalizedCurrency)) throw new Error("Trial balance currency must be a three-letter ISO currency code.");

    const [accounts, lines] = await Promise.all([
      tx.chartOfAccount.findMany({
        where: { organizationId: tenant.organizationId, isActive: true },
        orderBy: [{ code: "asc" }],
      }),
      tx.journalEntryLine.findMany({
        where: {
          organizationId: tenant.organizationId,
          journalEntry: {
            organizationId: tenant.organizationId,
            status: JournalEntryStatus.POSTED,
            currency: normalizedCurrency,
            ...(asOf ? { postingDate: { lte: asOf } } : {}),
          },
        },
        select: { accountId: true, debit: true, credit: true },
      }),
    ]);

    const balances = new Map<string, { debit: Prisma.Decimal; credit: Prisma.Decimal }>();
    for (const line of lines) {
      const balance = balances.get(line.accountId) ?? { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) };
      balance.debit = balance.debit.plus(line.debit);
      balance.credit = balance.credit.plus(line.credit);
      balances.set(line.accountId, balance);
    }
    const rows = accounts.map((account) => {
      const balance = balances.get(account.id) ?? { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) };
      const net = balance.debit.minus(balance.credit);
      return { accountId: account.id, code: account.code, name: account.name, type: account.type, debit: net.gt(0) ? net : new Prisma.Decimal(0), credit: net.lt(0) ? net.abs() : new Prisma.Decimal(0) };
    });
    const totals = rows.reduce((sum, row) => ({ debit: sum.debit.plus(row.debit), credit: sum.credit.plus(row.credit) }), { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) });
    return { asOf: asOf ?? new Date(), currency: normalizedCurrency, rows, totals, isBalanced: totals.debit.equals(totals.credit) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
/** Posts a source-linked operational journal inside the caller's transaction.
 * The source unique key makes retries safe; callers must update their source state
 * in the same transaction so the operational event and ledger cannot diverge.
 */
export async function postOperationalJournal(
  tx: Prisma.TransactionClient,
  tenant: TenantContext,
  input: { journalNumber: string; sourceType: string; sourceId: string; description: string; postingDate: Date; currency: string; lines: Array<{ accountCode: string; mappingKey?: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal; description?: string }> },
) {
  const currency = input.currency.trim().toUpperCase();
  const journalNumber = input.journalNumber.trim().toUpperCase();
  const sourceType = input.sourceType.trim();
  const sourceId = input.sourceId.trim();
  const description = input.description.trim();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Operational journal currency is invalid.");
  if (!journalNumber || journalNumber.length > 64) throw new Error("Operational journal number must contain between 1 and 64 characters.");
  if (!sourceType || sourceType.length > 64 || !sourceId || sourceId.length > 128) throw new Error("Operational journal source is invalid.");
  if (!description || description.length > 500) throw new Error("Operational journal description must contain between 1 and 500 characters.");
  if (!Number.isFinite(input.postingDate.getTime())) throw new Error("Operational journal posting date is invalid.");
  if (!Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 200) throw new Error("Operational journal must contain between 2 and 200 lines.");
  const existing = await tx.journalEntry.findFirst({ where: { organizationId: tenant.organizationId, sourceType, sourceId }, select: { id: true, status: true } });
  if (existing) {
    if (existing.status !== JournalEntryStatus.POSTED) throw new Error("An operational journal already exists but is not posted.");
    return existing;
  }
  await assertPostingDateInOpenPeriod(tx, tenant.organizationId, input.postingDate);
  const normalizedInput = input.lines.map((line) => {
    const accountCode = line.accountCode.trim().toUpperCase();
    const mappingKey = line.mappingKey?.trim().toUpperCase();
    if (!accountCode || (line.mappingKey !== undefined && !mappingKey)) throw new Error("Operational journal account reference is invalid.");
    const debit = line.debit ?? new Prisma.Decimal(0);
    const credit = line.credit ?? new Prisma.Decimal(0);
    if (!debit.isFinite() || !credit.isFinite() || debit.lt(0) || credit.lt(0) || debit.decimalPlaces() > 4 || credit.decimalPlaces() > 4) {
      throw new Error("Operational journal amounts must be finite, non-negative and have no more than four decimal places.");
    }
    if (debit.isZero() === credit.isZero()) throw new Error("Each operational journal line must contain either a debit or a credit, but not both.");
    return { accountCode, mappingKey, debit, credit, description: line.description?.trim() || null };
  });
  const codes = [...new Set(normalizedInput.map((line) => line.accountCode))];
  const mappingKeys = [...new Set(normalizedInput.flatMap((line) => line.mappingKey ? [line.mappingKey] : []))];
  const [accounts, mappings] = await Promise.all([
    tx.chartOfAccount.findMany({ where: { organizationId: tenant.organizationId, code: { in: codes }, isActive: true }, select: { id: true, code: true } }),
    tx.ledgerAccountMapping.findMany({ where: { organizationId: tenant.organizationId, key: { in: mappingKeys } }, select: { key: true, accountId: true, account: { select: { type: true, isActive: true } } } }),
  ]);
  const accountByCode = new Map(accounts.map((account) => [account.code, account.id]));
  const accountByMapping = new Map(mappings.map((mapping) => [mapping.key, mapping]));
  const lines = normalizedInput.map((line, index) => {
    const mapping = line.mappingKey ? accountByMapping.get(line.mappingKey) : undefined;
    if (mapping && !mapping.account.isActive) {
      throw new Error("A configured operational account mapping points to an inactive account. Activate or replace the mapping before posting.");
    }
    if (mapping && OPERATIONAL_ACCOUNT_MAPPING_TYPES[line.mappingKey!] !== mapping.account.type) {
      throw new Error("A configured operational account mapping has the wrong account type. Correct the mapping before posting.");
    }
    const accountId = mapping?.accountId ?? accountByCode.get(line.accountCode);
    if (!accountId) throw new Error("A required general-ledger account is missing, inactive, or unmapped. Configure the ledger account mappings and starter chart.");
    return { accountId, lineNumber: index + 1, debit: line.debit, credit: line.credit, description: line.description };
  });
  assertBalanced(lines);
  const entry = await tx.journalEntry.create({ data: { organizationId: tenant.organizationId, journalNumber, sourceType, sourceId, description, postingDate: input.postingDate, currency, status: JournalEntryStatus.POSTED, createdByUserId: tenant.userId, postedAt: new Date(), lines: { create: lines } }, include: { lines: true } });
  await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.operational_journal_posted", entityType: "JournalEntry", entityId: entry.id, metadata: { journalNumber: entry.journalNumber, sourceType, sourceId, currency, lineCount: lines.length } } });
  return entry;
}
export const OPERATIONAL_ACCOUNT_MAPPING_TYPES: Record<string, AccountType> = {
  RETAINED_EARNINGS: AccountType.EQUITY,
  CASH: AccountType.ASSET,
  ACCOUNTS_RECEIVABLE: AccountType.ASSET,
  INVENTORY: AccountType.ASSET,
  INPUT_TAX_RECOVERABLE: AccountType.ASSET,
  SUPPLIER_ADVANCES: AccountType.ASSET,
  ACCOUNTS_PAYABLE: AccountType.LIABILITY,
  OUTPUT_TAX_PAYABLE: AccountType.LIABILITY,
  WITHHOLDING_TAX_PAYABLE: AccountType.LIABILITY,
  GOODS_RECEIVED_NOT_INVOICED: AccountType.LIABILITY,
  CUSTOMER_ADVANCES: AccountType.LIABILITY,
  SALES_REVENUE: AccountType.REVENUE,
  COST_OF_GOODS_SOLD: AccountType.EXPENSE,
  INVENTORY_ADJUSTMENT_GAIN: AccountType.REVENUE,
  INVENTORY_ADJUSTMENT_LOSS: AccountType.EXPENSE,
  INVENTORY_OPENING_BALANCE: AccountType.EQUITY,
  INVENTORY_INTERNAL_USE: AccountType.EXPENSE,
  OPERATING_EXPENSE: AccountType.EXPENSE,
};

export async function setLedgerAccountMapping(tenant: TenantContext, key: string, accountId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const normalizedKey = key.trim().toUpperCase();
  const expectedType = OPERATIONAL_ACCOUNT_MAPPING_TYPES[normalizedKey];
  if (!expectedType) throw new Error("Unsupported operational account mapping key.");
  return prisma.$transaction(async (tx) => {
    const account = await tx.chartOfAccount.findFirst({ where: { id: accountId, organizationId: tenant.organizationId, isActive: true } });
    if (!account) throw new Error("Active ledger account not found in this organization.");
    if (account.type !== expectedType) throw new Error("The selected account has the wrong account type for this mapping.");
    const mapping = await tx.ledgerAccountMapping.upsert({ where: { organizationId_key: { organizationId: tenant.organizationId, key: normalizedKey } }, create: { organizationId: tenant.organizationId, key: normalizedKey, accountId: account.id }, update: { accountId: account.id }, include: { account: true } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.ledger.account_mapping_updated", entityType: "LedgerAccountMapping", entityId: mapping.id, metadata: { key: normalizedKey, accountCode: account.code } } });
    return mapping;
  });
}

export async function listLedgerAccountMappings(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.ledgerAccountMapping.findMany({ where: { organizationId: tenant.organizationId }, include: { account: { select: { id: true, code: true, name: true, type: true, isActive: true } } }, orderBy: { key: "asc" } });
}
