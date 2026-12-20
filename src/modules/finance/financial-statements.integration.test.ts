import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createJournalEntry, createLedgerAccount, getTrialBalance, postJournalEntry, setLedgerAccountMapping } from "./general-ledger";
import { getWithholdingLiabilityReconciliation } from "./withholding-reconciliation";
import { getFinancialStatements } from "./financial-statements";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("financial statement reporting", () => {
  afterAll(async () => {
    for (const id of organizationIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    }
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("builds a balanced statement from posted ledger activity for the requested tenant and period", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: { email: "financial-report-" + suffix + "@example.invalid" },
    });
    userIds.push(user.id);
    const organization = await prisma.organization.create({
      data: { name: "Financial report tenant", slug: "financial-report-" + suffix },
    });
    organizationIds.push(organization.id);

    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "financial-report-test",
      permissions: new Set([PERMISSIONS.ledgerManage, PERMISSIONS.reportsRead]),
    };

    const cash = await createLedgerAccount(tenant, {
      code: "1000", name: "Cash", type: "ASSET",
    });
    const capital = await createLedgerAccount(tenant, {
      code: "3000", name: "Capital", type: "EQUITY",
    });
    const revenue = await createLedgerAccount(tenant, {
      code: "4000", name: "Sales", type: "REVENUE",
    });
    const expense = await createLedgerAccount(tenant, {
      code: "5000", name: "Operating costs", type: "EXPENSE",
    });

    const journals = [
      {
        journalNumber: "REPORT-PRIOR-REVENUE-" + suffix,
        description: "Prior-period revenue",
        postingDate: "2025-12-31",
        currency: "NGN",
        lines: [{ accountId: cash.id, debit: "100" }, { accountId: revenue.id, credit: "100" }],
      },
      {
        journalNumber: "REPORT-CAPITAL-" + suffix,
        description: "Initial capital",
        postingDate: "2026-06-15",
        currency: "NGN",
        lines: [{ accountId: cash.id, debit: "1000" }, { accountId: capital.id, credit: "1000" }],
      },
      {
        journalNumber: "REPORT-SALE-" + suffix,
        description: "Sales revenue",
        postingDate: "2026-06-15",
        currency: "NGN",
        lines: [{ accountId: cash.id, debit: "800" }, { accountId: revenue.id, credit: "800" }],
      },
      {
        journalNumber: "REPORT-EXPENSE-" + suffix,
        description: "Operating expense",
        postingDate: "2026-06-15",
        currency: "NGN",
        lines: [{ accountId: expense.id, debit: "300" }, { accountId: cash.id, credit: "300" }],
      },
      {
        journalNumber: "REPORT-FUTURE-REVENUE-" + suffix,
        description: "Future-period revenue",
        postingDate: "2027-01-01",
        currency: "NGN",
        lines: [{ accountId: cash.id, debit: "50" }, { accountId: revenue.id, credit: "50" }],
      },
      {
        journalNumber: "REPORT-USD-REVENUE-" + suffix,
        description: "Foreign-currency revenue",
        postingDate: "2026-06-15",
        currency: "USD",
        lines: [{ accountId: cash.id, debit: "999" }, { accountId: revenue.id, credit: "999" }],
      },
    ];

    for (const journal of journals) {
      const draft = await createJournalEntry(tenant, {
        ...journal,
        postingDate: journal.postingDate,
        currency: journal.currency,
      });
      await postJournalEntry(tenant, draft.id);
    }

    const otherOrganization = await prisma.organization.create({
      data: { name: "Other financial report tenant", slug: "other-financial-report-" + suffix },
    });
    organizationIds.push(otherOrganization.id);
    const otherTenant: TenantContext = {
      organizationId: otherOrganization.id,
      organizationName: otherOrganization.name,
      organizationSlug: otherOrganization.slug,
      userId: user.id,
      membershipId: "other-financial-report-test",
      permissions: new Set([PERMISSIONS.ledgerManage, PERMISSIONS.reportsRead]),
    };
    const otherCash = await createLedgerAccount(otherTenant, {
      code: "1000", name: "Other tenant cash", type: "ASSET",
    });
    const otherRevenue = await createLedgerAccount(otherTenant, {
      code: "4000", name: "Other tenant sales", type: "REVENUE",
    });
    const otherDraft = await createJournalEntry(otherTenant, {
      journalNumber: "OTHER-TENANT-SALE-" + suffix,
      postingDate: "2026-06-15",
      description: "Other tenant revenue",
      currency: "NGN",
      lines: [{ accountId: otherCash.id, debit: "777" }, { accountId: otherRevenue.id, credit: "777" }],
    });
    await postJournalEntry(otherTenant, otherDraft.id);

    const report = await getFinancialStatements(tenant, {
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-12-31T23:59:59.999Z"),
      currency: "NGN",
    });

    expect(report.totalRevenue.toFixed(2)).toBe("800.00");
    expect(report.unclosedEarnings.toFixed(2)).toBe("600.00");
    expect(report.totalExpenses.toFixed(2)).toBe("300.00");
    expect(report.periodProfit.toFixed(2)).toBe("500.00");
    expect(report.totalAssets.toFixed(2)).toBe("1600.00");
    expect(report.equityIncludingEarnings.toFixed(2)).toBe("1600.00");
    expect(report.balanceSheetDifference.toFixed(2)).toBe("0.00");
  });

  it("uses the organization's base currency for journal, trial balance and financial statement defaults", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "base-currency-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({
      data: { name: "USD base-currency tenant", slug: "base-currency-" + suffix, currency: "USD" },
    });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: "base-currency-test",
      permissions: new Set([PERMISSIONS.ledgerManage, PERMISSIONS.ledgerRead, PERMISSIONS.reportsRead, PERMISSIONS.financeRead]),
    };
    const cash = await createLedgerAccount(tenant, { code: "1000", name: "Cash", type: "ASSET" });
    const capital = await createLedgerAccount(tenant, { code: "3000", name: "Capital", type: "EQUITY" });
    const draft = await createJournalEntry(tenant, {
      journalNumber: "BASE-CURRENCY-" + suffix,
      postingDate: "2026-06-15",
      description: "Base-currency opening capital",
      lines: [{ accountId: cash.id, debit: "250" }, { accountId: capital.id, credit: "250" }],
    });
    expect(draft.currency).toBe("USD");
    await postJournalEntry(tenant, draft.id);

    const trialBalance = await getTrialBalance(tenant);
    expect(trialBalance.currency).toBe("USD");
    expect(trialBalance.totals.debit.toFixed(2)).toBe("250.00");
    expect(trialBalance.totals.credit.toFixed(2)).toBe("250.00");
    const explicitCurrencyTrialBalance = await getTrialBalance(tenant, undefined, "NGN");
    expect(explicitCurrencyTrialBalance.currency).toBe("NGN");
    expect(explicitCurrencyTrialBalance.totals.debit.toFixed(2)).toBe("0.00");

    const report = await getFinancialStatements(tenant, {
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-12-31T23:59:59.999Z"),
    });
    expect(report.currency).toBe("USD");
    expect(report.totalAssets.toFixed(2)).toBe("250.00");
    expect(report.equityIncludingEarnings.toFixed(2)).toBe("250.00");
    expect(report.balanceSheetDifference.toFixed(2)).toBe("0.00");

    const withholdingPayable = await createLedgerAccount(tenant, {
      code: "2500", name: "Withholding tax payable", type: "LIABILITY",
    });
    await setLedgerAccountMapping(tenant, "WITHHOLDING_TAX_PAYABLE", withholdingPayable.id);
    const withholdingReport = await getWithholdingLiabilityReconciliation(tenant, {
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-12-31T23:59:59.999Z"),
    });
    expect(withholdingReport.currency).toBe("USD");
    expect(withholdingReport.isReconciled).toBe(true);
  });

  it("rejects invalid date ranges before querying financial data", async () => {
    const tenant: TenantContext = {
      organizationId: randomUUID(),
      organizationName: "Invalid report tenant",
      organizationSlug: "invalid-report",
      userId: randomUUID(),
      membershipId: "invalid-report-test",
      permissions: new Set([PERMISSIONS.reportsRead]),
    };

    await expect(getFinancialStatements(tenant, {
      from: new Date("invalid"),
      to: new Date("2026-12-31T23:59:59.999Z"),
    })).rejects.toThrow("Financial statement date range is invalid.");

    await expect(getFinancialStatements(tenant, {
      from: new Date("2026-12-31T23:59:59.999Z"),
      to: new Date("2026-01-01T00:00:00.000Z"),
    })).rejects.toThrow("Financial statement date range is invalid.");
  });
});
