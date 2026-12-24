import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createJournalEntry, createLedgerAccount, postJournalEntry, seedStarterChartOfAccounts } from "./general-ledger";
import { createAccountingPeriod, closeAccountingPeriod } from "./accounting-periods";
import { findBankTransactionMatchCandidates, matchBankTransactionToLedgerLine, createBankReconciliation, completeBankReconciliation, findUnmatchedBankLedgerLines } from "./bank-reconciliation";
import { createBankAccount, importBankTransactions, listBankAccounts, listBankTransactions } from "./bank-management";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("bank account and statement management", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("registers a tenant bank account and imports idempotent statement rows", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "bank-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Bank tenant", slug: "bank-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "bank-test",
      permissions: new Set([PERMISSIONS.financeRead, PERMISSIONS.financeManage, PERMISSIONS.ledgerRead, PERMISSIONS.ledgerManage]),
    };
    await seedStarterChartOfAccounts(tenant);
    const cash = await prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: organization.id, code: "1000" } });
    const equity = await prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: organization.id, code: "3100" } });
    await expect(createBankAccount(tenant, { name: "Missing offset", bankName: "Test Bank", accountNumberLast4: "1234", currency: "NGN", accountId: cash.id, openingBalance: "1000", openingBalanceDate: "2026-11-30" })).rejects.toThrow("explicit offset account");
    await expect(createBankAccount(tenant, { name: "Invalid date", bankName: "Test Bank", accountNumberLast4: "1234", currency: "NGN", accountId: cash.id, openingBalance: "1000", openingBalanceDate: "2026-02-30", openingBalanceOffsetAccountId: equity.id })).rejects.toThrow("real calendar date");
    const openingAccount = await createBankAccount(tenant, { name: "Opening balance account", bankName: "Test Bank", accountNumberLast4: "5678", currency: "NGN", accountId: cash.id, openingBalance: "1000", openingBalanceDate: "2026-11-30", openingBalanceOffsetAccountId: equity.id });
    expect(openingAccount.openingBalance.toString()).toBe("1000");
    const openingJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "BANK_ACCOUNT_OPENING", sourceId: openingAccount.id }, include: { lines: true } });
    expect(openingJournal.status).toBe("POSTED");
    expect(openingJournal.postingDate.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(openingJournal.lines.reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0)).toString()).toBe("1000");
    expect(openingJournal.lines.reduce((sum, line) => sum.plus(line.credit), new Prisma.Decimal(0)).toString()).toBe("1000");
    await expect(createBankAccount(tenant, { name: "Duplicate ledger link", bankName: "Test Bank", accountNumberLast4: "9998", currency: "NGN", accountId: cash.id, openingBalance: "0" })).rejects.toThrow("dedicated GL asset account");
    const operatingCash = await createLedgerAccount(tenant, { code: "1090", name: "Operating bank asset", type: "ASSET" });
    const account = await createBankAccount(tenant, { name: "Operating", bankName: "Test Bank", accountNumberLast4: "1234", currency: "NGN", accountId: operatingCash.id, openingBalance: "0" });
    expect(account.currency).toBe("NGN");
    expect(account.openingBalance.toString()).toBe("0");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.bank_account.created", entityId: account.id } })).toBe(1);
    await expect(createBankReconciliation(tenant, { bankAccountId: account.id, periodStart: "2026-11-20", periodEnd: "2026-11-21", openingBalance: "1000.00001", closingBalance: "1000" })).rejects.toThrow("four decimal places");
    await expect(createBankReconciliation(tenant, { bankAccountId: account.id, periodStart: "2026-02-30", periodEnd: "2026-03-01", openingBalance: "1000", closingBalance: "1000" })).rejects.toThrow("real calendar dates");
    await expect(createBankReconciliation(tenant, { bankAccountId: account.id, periodStart: "2026-12-03", periodEnd: "2026-12-02", openingBalance: "1000", closingBalance: "1000" })).rejects.toThrow("valid reconciliation date range");
    const rows = [
      { transactionDate: "2026-12-01", description: "Customer receipt", reference: "BANK-001", amount: "2500", currency: "NGN", direction: "CREDIT" as const },
      { transactionDate: "2026-12-02", description: "Office supplies", reference: "BANK-002", amount: "500", currency: "NGN", direction: "DEBIT" as const },
    ];
    const imported = await importBankTransactions(tenant, account.id, rows);
    expect(imported).toEqual({ imported: 2, skipped: 0 });
    const repeated = await importBankTransactions(tenant, account.id, rows);
    expect(repeated).toEqual({ imported: 0, skipped: 2 });
    const transactions = await listBankTransactions(tenant, account.id);
    expect(transactions).toHaveLength(2);
    expect(transactions.every((row) => row.status === "UNMATCHED")).toBe(true);

    const receivables = await prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: organization.id, code: "1100" } });
    const journal = await createJournalEntry(tenant, {
      journalNumber: "BANK-RECEIPT-" + suffix.slice(0, 8),
      postingDate: "2026-12-01",
      description: "Customer receipt posted to bank",
      currency: "NGN",
      lines: [{ accountId: operatingCash.id, debit: "2500" }, { accountId: receivables.id, credit: "2500" }],
    });
    await postJournalEntry(tenant, journal.id);
    const receipt = transactions.find((row) => row.reference === "BANK-001")!;
    const candidates = await findBankTransactionMatchCandidates(tenant, receipt.id);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].journalNumber).toBe(journal.journalNumber);
    const matched = await matchBankTransactionToLedgerLine(tenant, receipt.id, candidates[0].id);
    expect(matched.status).toBe("MATCHED");
    const refreshed = await listBankTransactions(tenant, account.id);
    expect(refreshed.find((row) => row.reference === "BANK-001")?.status).toBe("MATCHED");
    await expect(matchBankTransactionToLedgerLine(tenant, receipt.id, candidates[0].id)).rejects.toThrow("already been matched");
    const session = await createBankReconciliation(tenant, { bankAccountId: account.id, periodStart: "2026-12-01", periodEnd: "2026-12-02", openingBalance: "1000", closingBalance: "3010" });
    expect(session.transactionCount).toBe(2);
    await expect(importBankTransactions(tenant, account.id, [{ transactionDate: "2026-12-02", description: "Late statement row", reference: "BANK-LATE", amount: "10", currency: "NGN", direction: "DEBIT" }])).rejects.toThrow("overlap an existing reconciliation session");
    await expect(completeBankReconciliation(tenant, session.id)).rejects.toThrow("All statement transactions must be matched");
    const expense = await prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: organization.id, code: "5000" } });
    const paymentJournal = await createJournalEntry(tenant, { journalNumber: "BANK-PAYMENT-" + suffix.slice(0, 8), postingDate: "2026-12-02", description: "Office supplies paid from bank", currency: "NGN", lines: [{ accountId: expense.id, debit: "500" }, { accountId: operatingCash.id, credit: "500" }] });
    await postJournalEntry(tenant, paymentJournal.id);
    const ledgerReview = await findUnmatchedBankLedgerLines(tenant, session.id);
    expect(ledgerReview).toHaveLength(1);
    expect(ledgerReview[0].journalNumber).toBe(paymentJournal.journalNumber);
    const payment = transactions.find((row) => row.reference === "BANK-002")!;
    const paymentCandidates = await findBankTransactionMatchCandidates(tenant, payment.id);
    expect(paymentCandidates).toHaveLength(1);
    await matchBankTransactionToLedgerLine(tenant, payment.id, paymentCandidates[0].id);
    expect(await findUnmatchedBankLedgerLines(tenant, session.id)).toHaveLength(0);
    const extraJournal = await createJournalEntry(tenant, {
      journalNumber: "BANK-UNMATCHED-" + suffix.slice(0, 8),
      postingDate: "2026-12-02",
      description: "Additional bank receipt awaiting statement match",
      currency: "NGN",
      lines: [{ accountId: operatingCash.id, debit: "10" }, { accountId: receivables.id, credit: "10" }],
    });
    await postJournalEntry(tenant, extraJournal.id);
    const extraLine = await prisma.journalEntryLine.findFirstOrThrow({
      where: { organizationId: organization.id, journalEntryId: extraJournal.id, accountId: operatingCash.id },
    });
    await expect(completeBankReconciliation(tenant, session.id)).rejects.toThrow("All posted bank-ledger entries");
    const lateStatementRow = await prisma.bankTransaction.create({
      data: {
        organizationId: organization.id,
        bankAccountId: account.id,
        transactionDate: new Date("2026-12-02T12:00:00.000Z"),
        description: "Additional bank receipt",
        reference: "BANK-LATE-" + suffix.slice(0, 8),
        amount: new Prisma.Decimal("10"),
        currency: "NGN",
        direction: "CREDIT",
        reconciliationId: session.id,
      },
    });
    await matchBankTransactionToLedgerLine(tenant, lateStatementRow.id, extraLine.id);
    const completed = await completeBankReconciliation(tenant, session.id);
    expect(completed.status).toBe("COMPLETED");
    expect(completed.closingBalance).toBe("3010");
    await expect(completeBankReconciliation(tenant, session.id)).rejects.toThrow("already completed");

    // A batch spanning a reconciliation period must remain importable when
    // none of its individual rows falls inside that period.
    const gapSession = await createBankReconciliation(tenant, {
      bankAccountId: account.id,
      periodStart: "2026-12-10",
      periodEnd: "2026-12-11",
      openingBalance: "3000",
      closingBalance: "3000",
    });
    expect(gapSession.transactionCount).toBe(0);
    const aroundPeriod = await importBankTransactions(tenant, account.id, [
      { transactionDate: "2026-12-09", description: "Before session", reference: "BANK-BEFORE", amount: "10", currency: "NGN", direction: "DEBIT" },
      { transactionDate: "2026-12-12", description: "After session", reference: "BANK-AFTER", amount: "10", currency: "NGN", direction: "CREDIT" },
    ]);
    expect(aroundPeriod).toEqual({ imported: 2, skipped: 0 });

    // The banking workspace must not silently hide statement rows after 500.
    const largeImport = Array.from({ length: 500 }, (_, index) => ({
      transactionDate: "2026-12-20",
      description: "Bulk statement row " + index,
      reference: "BANK-BULK-" + suffix.slice(0, 8) + "-" + index,
      amount: "1",
      currency: "NGN",
      direction: "CREDIT" as const,
    }));
    expect(await importBankTransactions(tenant, account.id, largeImport)).toEqual({ imported: 500, skipped: 0 });
    expect(await importBankTransactions(tenant, account.id, [{
      transactionDate: "2026-12-20",
      description: "Statement row beyond first page",
      reference: "BANK-BULK-LAST-" + suffix.slice(0, 8),
      amount: "1",
      currency: "NGN",
      direction: "CREDIT",
    }])).toEqual({ imported: 1, skipped: 0 });
    expect(await listBankTransactions(tenant, account.id)).toHaveLength(506);

    expect(await listBankAccounts(tenant)).toHaveLength(2);
    await expect(importBankTransactions(tenant, account.id, [{ ...rows[0], transactionDate: "2026-12-03", currency: "USD", reference: "WRONG-CURRENCY" }])).rejects.toThrow("currency");
    await expect(importBankTransactions(tenant, account.id, [{ ...rows[0], transactionDate: "2026-02-30", reference: "INVALID-DATE" }])).rejects.toThrow("real calendar date");
    await expect(listBankTransactions({ ...tenant, organizationId: randomUUID() }, account.id)).rejects.toThrow("not found");

    // A non-zero opening balance must respect period controls and roll back
    // the bank-account insert when its posting date is closed.
    const closedPeriod = await createAccountingPeriod(tenant, { name: "Closed opening period", startDate: "2026-10-01", endDate: "2026-10-31" });
    await closeAccountingPeriod(tenant, closedPeriod.id);
    const closedPeriodCash = await createLedgerAccount(tenant, { code: "1091", name: "Closed-period bank asset", type: "ASSET" });
    await expect(createBankAccount(tenant, {
      name: "Closed-period opening",
      bankName: "Test Bank",
      accountNumberLast4: "9999",
      currency: "NGN",
      accountId: closedPeriodCash.id,
      openingBalance: "25",
      openingBalanceDate: "2026-10-15",
      openingBalanceOffsetAccountId: equity.id,
    })).rejects.toThrow("closed accounting period");
    expect(await prisma.bankAccount.count({ where: { organizationId: organization.id } })).toBe(2);
    expect(await prisma.journalEntry.count({ where: { organizationId: organization.id, sourceType: "BANK_ACCOUNT_OPENING" } })).toBe(1);
  });
});
