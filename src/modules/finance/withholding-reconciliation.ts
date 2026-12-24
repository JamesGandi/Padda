import "server-only";

import { JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { calculateWithholdingLiabilityReconciliation } from "./withholding-reconciliation-calculations";

export async function getWithholdingLiabilityReconciliation(
  tenant: TenantContext,
  input: { from: Date; to: Date; currency?: string },
) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  if (!Number.isFinite(input.from.getTime()) || !Number.isFinite(input.to.getTime()) || input.from > input.to) {
    throw new Error("Withholding reconciliation date range is invalid.");
  }
  const from = new Date(input.from);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(input.to);
  to.setUTCHours(23, 59, 59, 999);
  const requestedCurrency = input.currency?.trim().toUpperCase();
  if (requestedCurrency && !/^[A-Z]{3}$/.test(requestedCurrency)) throw new Error("Reconciliation currency must be a three-letter ISO currency code.");

  // The liability mapping, ledger lines, supplier payments and remittances
  // must describe one database state while a reconciliation is calculated.
  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } });
    if (!organization) throw new Error("Organization not found.");
    const currency = requestedCurrency ?? organization.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Organization base currency must be a three-letter ISO currency code.");
    const mapping = await tx.ledgerAccountMapping.findFirst({
      where: {
        organizationId: tenant.organizationId,
        key: "WITHHOLDING_TAX_PAYABLE",
        account: { isActive: true, type: "LIABILITY" },
      },
      include: { account: { select: { id: true, code: true, name: true } } },
    });
    if (!mapping) {
      throw new Error("Configure an active liability account for the WITHHOLDING_TAX_PAYABLE ledger mapping before reconciling.");
    }

    const [ledgerLines, payments, remittances] = await Promise.all([
      tx.journalEntryLine.findMany({
        where: {
          organizationId: tenant.organizationId,
          accountId: mapping.accountId,
          journalEntry: {
            organizationId: tenant.organizationId,
            status: JournalEntryStatus.POSTED,
            currency,
            postingDate: { lte: to },
          },
        },
        select: { debit: true, credit: true, journalEntry: { select: { postingDate: true, sourceType: true } } },
      }),
      tx.supplierPayment.findMany({
        where: { organizationId: tenant.organizationId, currency, paidAt: { lte: to }, withholdingAmount: { gt: 0 } },
        select: {
          withholdingAmount: true,
          paidAt: true,
          withholdingRemittanceAllocations: {
            where: { remittance: { organizationId: tenant.organizationId, paidAt: { lt: from } } },
            select: { amount: true },
          },
        },
      }),
      tx.withholdingRemittance.findMany({
        where: { organizationId: tenant.organizationId, currency, paidAt: { lte: to } },
        select: { amount: true, paidAt: true },
      }),
    ]);

    const report = calculateWithholdingLiabilityReconciliation({
      lines: ledgerLines.map((line) => ({
        debit: line.debit,
        credit: line.credit,
        postingDate: line.journalEntry.postingDate,
        sourceType: line.journalEntry.sourceType,
      })),
      payments: payments.map((payment) => ({
        withholdingAmount: payment.withholdingAmount,
        paidAt: payment.paidAt,
        remittedBefore: payment.withholdingRemittanceAllocations.reduce(
          (sum, allocation) => sum.plus(allocation.amount),
          new Prisma.Decimal(0),
        ),
      })),
      remittances,
      from,
      to,
    });
    return { ...report, from, to, currency, account: mapping.account };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
