import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { seedStarterChartOfAccounts } from "./general-ledger";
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
    const account = await createBankAccount(tenant, { name: "Operating", bankName: "Test Bank", accountNumberLast4: "1234", currency: "NGN", accountId: cash.id, openingBalance: "1000" });
    expect(account.currency).toBe("NGN");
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
    expect(await listBankAccounts(tenant)).toHaveLength(1);
    await expect(importBankTransactions(tenant, account.id, [{ ...rows[0], currency: "USD", reference: "WRONG-CURRENCY" }])).rejects.toThrow("currency");
    await expect(listBankTransactions({ ...tenant, organizationId: randomUUID() }, account.id)).rejects.toThrow("not found");
  });
});
