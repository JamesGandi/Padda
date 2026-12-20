import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createAccountingPeriod, closeAccountingPeriod, reopenAccountingPeriod, generateFiscalYearPeriods, getAccountingPeriodCloseReadiness, getFiscalYearCloseReadiness, listFiscalYears } from "./accounting-periods";
import { createJournalEntry, createLedgerAccount, postJournalEntry } from "./general-ledger";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("accounting period controls", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("prevents overlapping periods and journal posting into closed periods, with audited reopening", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "period-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "Period tenant", slug: "period-" + suffix } });
    organizationIds.push(organization.id);
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: "period-test", permissions: new Set([PERMISSIONS.ledgerRead, PERMISSIONS.ledgerManage]) };
    const period = await createAccountingPeriod(tenant, { name: "January 2026", startDate: "2026-01-01", endDate: "2026-01-31" });
    await expect(createAccountingPeriod(tenant, { name: "Overlapping", startDate: "2026-01-15", endDate: "2026-02-15" })).rejects.toThrow("overlap");
    const cash = await createLedgerAccount(tenant, { code: "1000", name: "Cash", type: "ASSET" });
    const capital = await createLedgerAccount(tenant, { code: "3000", name: "Capital", type: "EQUITY" });
    const draft = await createJournalEntry(tenant, { journalNumber: "PERIOD-001", postingDate: "2026-01-15", description: "Opening capital", lines: [{ accountId: cash.id, debit: "100" }, { accountId: capital.id, credit: "100" }] });
    await expect(closeAccountingPeriod(tenant, period.id)).rejects.toThrow("draft journals");
    const blockedReadiness = await getAccountingPeriodCloseReadiness(tenant, period.id);
    expect(blockedReadiness.ready).toBe(false);
    expect(blockedReadiness.checks.find((check) => check.key === "draft_journals")?.count).toBe(1);
    await postJournalEntry(tenant, draft.id);
    await closeAccountingPeriod(tenant, period.id);
    const blocked = await createJournalEntry(tenant, { journalNumber: "PERIOD-002", postingDate: "2026-01-20", description: "Late journal", lines: [{ accountId: cash.id, debit: "10" }, { accountId: capital.id, credit: "10" }] });
    await expect(postJournalEntry(tenant, blocked.id)).rejects.toThrow("closed accounting period");
    await reopenAccountingPeriod(tenant, period.id);
    await expect(postJournalEntry(tenant, blocked.id)).resolves.toMatchObject({ status: "POSTED" });
    const generated = await generateFiscalYearPeriods(tenant, { fiscalYearName: "FY 2026/27", startDate: "2026-04-01" });
    expect(generated.count).toBe(12);
    expect(generated.fiscalYear.name).toBe("FY 2026/27");
    expect(generated.fiscalYear.startDate.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(await prisma.accountingPeriod.count({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id } })).toBe(12);
    expect(await prisma.fiscalYear.count({ where: { organizationId: organization.id } })).toBe(1);
    const fiscalYearRegister = await listFiscalYears(tenant);
    expect(fiscalYearRegister).toHaveLength(1);
    expect(fiscalYearRegister[0]._count.periods).toBe(12);
    const fiscalYearReadiness = await getFiscalYearCloseReadiness(tenant, generated.fiscalYear.id);
    expect(fiscalYearReadiness.ready).toBe(false);
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_configured")?.passed).toBe(true);
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_contiguous")?.passed).toBe(true);
    const firstFiscalPeriod = await prisma.accountingPeriod.findFirstOrThrow({ where: { organizationId: organization.id, fiscalYearId: generated.fiscalYear.id, startDate: generated.periods[0].startDate } });
    await prisma.accountingPeriod.update({ where: { organizationId_id: { organizationId: organization.id, id: firstFiscalPeriod.id } }, data: { endDate: new Date("2026-04-29T23:59:59.999Z") } });
    const incompleteCoverage = await getFiscalYearCloseReadiness(tenant, generated.fiscalYear.id);
    expect(incompleteCoverage.checks.find((check) => check.key === "periods_contiguous")?.passed).toBe(false);
    await prisma.accountingPeriod.update({ where: { organizationId_id: { organizationId: organization.id, id: firstFiscalPeriod.id } }, data: { endDate: new Date("2026-04-30T23:59:59.999Z") } });
    expect(fiscalYearReadiness.checks.find((check) => check.key === "periods_closed")?.count).toBe(12);
    expect(generated.periods[0].startDate.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(generated.periods[11].endDate.toISOString().slice(0, 10)).toBe("2027-03-31");
    await expect(generateFiscalYearPeriods(tenant, { fiscalYearName: "Duplicate FY", startDate: "2026-04-01" })).rejects.toThrow("conflicts");
    await expect(generateFiscalYearPeriods(tenant, { fiscalYearName: "FY 2026/27", startDate: "2027-04-01" })).rejects.toThrow("conflicts");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.accounting_period.closed", entityId: period.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.accounting_period.reopened", entityId: period.id } })).toBe(1);
  });
});
