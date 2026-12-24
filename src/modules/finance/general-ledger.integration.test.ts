import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenPermissionError, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createJournalEntry, createLedgerAccount, getTrialBalance, listJournalEntries, listLedgerAccounts, postJournalEntry, reverseJournalEntry, seedStarterChartOfAccounts, setLedgerAccountMapping, listLedgerAccountMappings, postOperationalJournal } from "./general-ledger";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("general ledger foundation", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("isolates accounts by tenant and posts balanced journals with auditable reversals", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "ledger-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Ledger tenant", slug: "ledger-" + suffix } });
    const other = await prisma.organization.create({ data: { name: "Other ledger tenant", slug: "other-ledger-" + suffix } });
    organizationIds.push(organization.id, other.id);
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "ledger-test", permissions: new Set([PERMISSIONS.ledgerRead, PERMISSIONS.ledgerManage]) };
    const cash = await createLedgerAccount(tenant, { code: "1000", name: "Cash at bank", type: "ASSET", isControl: true });
    const revenue = await createLedgerAccount(tenant, { code: "4000", name: "Sales revenue", type: "REVENUE" });
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.account_created", entityId: cash.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.account_created", entityId: revenue.id } })).toBe(1);
    const foreign = await createLedgerAccount({ ...tenant, organizationId: other.id }, { code: "1000", name: "Foreign cash", type: "ASSET" });
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-X", postingDate: "2026-12-19", description: "Cross-tenant", lines: [{ accountId: foreign.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("active and belong");
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-BAD-DATE", postingDate: "2026-02-30", description: "Invalid date", lines: [{ accountId: cash.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("valid calendar date");
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-BAD-FORMAT-2", postingDate: "2026/12/19", description: "Invalid date separator", lines: [{ accountId: cash.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("YYYY-MM-DD");
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-BAD-FORMAT", postingDate: "19/12/2026", description: "Invalid date format", lines: [{ accountId: cash.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("YYYY-MM-DD");
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-SOURCE-TYPE-ONLY", postingDate: "2026-12-19", description: "Missing source ID", sourceType: "  SUPPLIER_PAYMENT  ", sourceId: "   ", lines: [{ accountId: cash.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("supplied together");
    await expect(createJournalEntry(tenant, { journalNumber: "JRN-SOURCE-ID-ONLY", postingDate: "2026-12-19", description: "Missing source type", sourceType: "   ", sourceId: "source-123", lines: [{ accountId: cash.id, debit: "10" }, { accountId: revenue.id, credit: "10" }] })).rejects.toThrow("supplied together");
    const unbalanced = await createJournalEntry(tenant, { journalNumber: "JRN-001", postingDate: "2026-12-19", description: "Unbalanced draft", lines: [{ accountId: cash.id, debit: "100" }, { accountId: revenue.id, credit: "90" }] });
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.journal_draft_created", entityId: unbalanced.id } })).toBe(1);
    await expect(postJournalEntry(tenant, unbalanced.id)).rejects.toThrow("not balanced");
    const accountToDeactivate = await createLedgerAccount(tenant, { code: "6990", name: "Temporary posting account", type: "EXPENSE" });
    const staleAccountDraft = await createJournalEntry(tenant, {
      journalNumber: "JRN-INACTIVE-ACCOUNT",
      postingDate: "2026-12-19",
      description: "Account deactivated after draft creation",
      lines: [{ accountId: cash.id, debit: "25" }, { accountId: accountToDeactivate.id, credit: "25" }],
    });
    await prisma.chartOfAccount.update({ where: { id: accountToDeactivate.id }, data: { isActive: false } });
    await expect(postJournalEntry(tenant, staleAccountDraft.id)).rejects.toThrow("still be active");
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: staleAccountDraft.id } })).status).toBe("DRAFT");
    const journal = await createJournalEntry(tenant, { journalNumber: "JRN-002", postingDate: "2026-12-19", description: "Initial capital contribution", lines: [{ accountId: cash.id, debit: "125000.50" }, { accountId: revenue.id, credit: "125000.50" }] });
    expect(journal.status).toBe("DRAFT");
    const posted = await postJournalEntry(tenant, journal.id);
    expect(posted.status).toBe("POSTED");
    expect(posted.postedAt).toBeTruthy();
    const trialBalanceBeforeReversal = await getTrialBalance(tenant, new Date("2026-12-19T23:59:59.999Z"));
    expect(trialBalanceBeforeReversal.isBalanced).toBe(true);
    expect(trialBalanceBeforeReversal.totals.debit.toString()).toBe("125000.5");
    expect(trialBalanceBeforeReversal.totals.credit.toString()).toBe("125000.5");
    await expect(postJournalEntry(tenant, journal.id)).rejects.toThrow("Only draft");
    const reversal = await reverseJournalEntry(tenant, journal.id, "JRN-REV-001", new Date("2026-12-20T00:00:00.000Z"));
    expect(reversal.status).toBe("POSTED");
    expect(reversal.reversalOfId).toBe(journal.id);
    expect(reversal.lines[0].debit.toString()).toBe("0");
    expect(reversal.lines[0].credit.toString()).toBe("125000.5");
    await expect(reverseJournalEntry(tenant, journal.id, "JRN-REV-002")).rejects.toThrow("already been reversed");
    const starterChart = await seedStarterChartOfAccounts(tenant);
    expect(starterChart).toHaveLength(19);
    expect(await seedStarterChartOfAccounts(tenant)).toHaveLength(19);
    const seededWithholdingMapping = await prisma.ledgerAccountMapping.findFirst({ where: { organizationId: organization.id, key: "WITHHOLDING_TAX_PAYABLE" }, include: { account: true } });
    expect(seededWithholdingMapping?.account.code).toBe("2500");
    const openingBalanceMapping = await prisma.ledgerAccountMapping.findFirst({ where: { organizationId: organization.id, key: "INVENTORY_OPENING_BALANCE" }, include: { account: true } });
    expect(openingBalanceMapping?.account.code).toBe("3200");
    const internalUseMapping = await prisma.ledgerAccountMapping.findFirst({ where: { organizationId: organization.id, key: "INVENTORY_INTERNAL_USE" }, include: { account: true } });
    expect(internalUseMapping?.account.code).toBe("6000");
    const finalTrialBalance = await getTrialBalance(tenant);
    expect(finalTrialBalance.isBalanced).toBe(true);
    expect(finalTrialBalance.totals.debit.toString()).toBe("0");
    expect(finalTrialBalance.totals.credit.toString()).toBe("0");
    expect(await listLedgerAccounts(tenant)).toHaveLength(20);
    const customCash = await createLedgerAccount(tenant, { code: "1010", name: "Operating bank", type: "ASSET" });
    const withholdingPayable = await createLedgerAccount(tenant, { code: "2510", name: "Withholding tax payable", type: "LIABILITY" });
    const withholdingMapping = await setLedgerAccountMapping(tenant, "WITHHOLDING_TAX_PAYABLE", withholdingPayable.id);
    expect(withholdingMapping.account.code).toBe("2510");
    const cashMapping = await setLedgerAccountMapping(tenant, "CASH", customCash.id);
    expect(cashMapping.account.code).toBe("1010");
    await prisma.chartOfAccount.update({ where: { id: customCash.id }, data: { isActive: false } });
    await expect(prisma.$transaction((tx) => postOperationalJournal(tx, tenant, {
      journalNumber: "OP-INACTIVE-MAPPING", sourceType: "TEST_OPERATIONAL", sourceId: randomUUID(),
      description: "Must not fall back from an inactive configured mapping", postingDate: new Date("2026-12-19T12:00:00.000Z"), currency: "NGN",
      lines: [{ accountCode: "1000", mappingKey: "CASH", debit: new Prisma.Decimal("10") }, { accountCode: "4000", credit: new Prisma.Decimal("10") }],
    }))).rejects.toThrow("mapping points to an inactive account");
    expect((await listLedgerAccountMappings(tenant)).find((mapping) => mapping.key === "CASH")?.account.id).toBe(customCash.id);
    await expect(setLedgerAccountMapping(tenant, "CASH", revenue.id)).rejects.toThrow("wrong account type");
    await expect(setLedgerAccountMapping(tenant, "UNKNOWN_MAPPING", customCash.id)).rejects.toThrow("Unsupported");
    const operationalSourceId = randomUUID();
    const operationalInput = {
      journalNumber: "OP-VALID-001",
      sourceType: "TEST_OPERATIONAL",
      sourceId: operationalSourceId,
      description: "Validated operational posting",
      postingDate: new Date("2026-12-19T12:00:00.000Z"),
      currency: "NGN",
      lines: [
        { accountCode: "1000", debit: new Prisma.Decimal("10.1234") },
        { accountCode: "4000", credit: new Prisma.Decimal("10.1234") },
      ],
    };
    const operationalJournal = await prisma.$transaction((tx) => postOperationalJournal(tx, tenant, operationalInput));
    expect(operationalJournal.status).toBe("POSTED");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.operational_journal_posted", entityId: operationalJournal.id } })).toBe(1);
    const retriedOperationalJournal = await prisma.$transaction((tx) => postOperationalJournal(tx, tenant, operationalInput));
    expect(retriedOperationalJournal.id).toBe(operationalJournal.id);
    await expect(prisma.$transaction((tx) => postOperationalJournal(tx, tenant, {
      ...operationalInput, journalNumber: "OP-NEGATIVE", sourceId: randomUUID(),
      lines: [{ accountCode: "1000", debit: new Prisma.Decimal("-1") }, { accountCode: "4000", credit: new Prisma.Decimal("-1") }],
    }))).rejects.toThrow("finite, non-negative");
    await expect(prisma.$transaction((tx) => postOperationalJournal(tx, tenant, {
      ...operationalInput, journalNumber: "OP-BOTH-SIDES", sourceId: randomUUID(),
      lines: [{ accountCode: "1000", debit: new Prisma.Decimal("10"), credit: new Prisma.Decimal("1") }, { accountCode: "4000", credit: new Prisma.Decimal("9") }],
    }))).rejects.toThrow("either a debit or a credit");
    await expect(prisma.$transaction((tx) => postOperationalJournal(tx, tenant, {
      ...operationalInput, journalNumber: "OP-PRECISION", sourceId: randomUUID(),
      lines: [{ accountCode: "1000", debit: new Prisma.Decimal("10.00001") }, { accountCode: "4000", credit: new Prisma.Decimal("10.00001") }],
    }))).rejects.toThrow("four decimal places");
    expect(await listJournalEntries(tenant)).toHaveLength(5);
    await expect(listJournalEntries({ ...tenant, permissions: new Set() })).rejects.toBeInstanceOf(ForbiddenPermissionError);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.journal_posted", entityId: journal.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.ledger.journal_reversed", entityId: journal.id } })).toBe(1);
    await prisma.accountingPeriod.create({
      data: {
        organizationId: organization.id,
        name: "Closed test period",
        startDate: new Date("2026-12-01T00:00:00.000Z"),
        endDate: new Date("2026-12-31T23:59:59.999Z"),
        status: "CLOSED",
        closedAt: new Date("2026-12-31T23:59:59.999Z"),
        closedByUserId: user.id,
      },
    });
    await expect(prisma.$transaction((tx) => postOperationalJournal(tx, tenant, {
      journalNumber: "OP-CLOSED-001",
      sourceType: "TEST_OPERATIONAL",
      sourceId: randomUUID(),
      description: "Must not post into a closed period",
      postingDate: new Date("2026-12-19T12:00:00.000Z"),
      currency: "NGN",
      lines: [
        { accountCode: "1000", debit: new Prisma.Decimal("10") },
        { accountCode: "4000", credit: new Prisma.Decimal("10") },
      ],
    }))).rejects.toThrow("closed accounting period");
  });
});
