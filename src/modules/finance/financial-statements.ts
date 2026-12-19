import "server-only";

import { JournalEntryStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { calculateFinancialStatements } from "./financial-statement-calculations";

export { calculateFinancialStatements } from "./financial-statement-calculations";

export async function getFinancialStatements(tenant: TenantContext, input: { from: Date; to: Date; currency?: string }) {
  assertPermission(tenant, PERMISSIONS.reportsRead);
  if (!Number.isFinite(input.from.getTime()) || !Number.isFinite(input.to.getTime()) || input.from > input.to) throw new Error("Financial statement date range is invalid.");
  const currency = (input.currency ?? "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Report currency must be a three-letter ISO currency code.");
  const [accounts, lines] = await Promise.all([
    prisma.chartOfAccount.findMany({ where: { organizationId: tenant.organizationId }, select: { id: true, code: true, name: true, type: true }, orderBy: [{ code: "asc" }] }),
    prisma.journalEntryLine.findMany({
      where: { organizationId: tenant.organizationId, journalEntry: { organizationId: tenant.organizationId, status: JournalEntryStatus.POSTED, currency, postingDate: { lte: input.to } } },
      select: { accountId: true, debit: true, credit: true, journalEntry: { select: { postingDate: true } } },
    }),
  ]);
  return calculateFinancialStatements(accounts, lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit, postingDate: line.journalEntry.postingDate })), input.from, input.to, currency);
}
