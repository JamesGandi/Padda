import "server-only";

import { JournalEntryStatus, Prisma, SalesInvoiceStatus, SupplierBillStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { assertSubledgerReconciliationDate, calculateSubledgerControlBalance } from "./subledger-reconciliation-calculations";

/**
 * Compares open AP and AR source-document balances with mapped general-ledger
 * control accounts at a UTC date boundary. AR allocations use immutable
 * effective-dated events; AP allocations use their supplier payment dates.
 */
export async function getSubledgerControlReconciliation(
  tenant: TenantContext,
  input: { asOf: Date; currency?: string },
) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  if (!(input.asOf instanceof Date) || !Number.isFinite(input.asOf.getTime())) {
    throw new Error("Reconciliation date is invalid.");
  }

  const asOf = new Date(input.asOf);
  asOf.setUTCHours(23, 59, 59, 999);

  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { currency: true, customerAllocationEventsCutoverAt: true },
    });
    if (!organization) throw new Error("Organization not found.");
    assertSubledgerReconciliationDate(asOf, organization.customerAllocationEventsCutoverAt);

    const currency = (input.currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new Error("Reconciliation currency must be a three-letter ISO currency code.");
    }

    const [receivableMapping, payableMapping] = await Promise.all([
      tx.ledgerAccountMapping.findFirst({
        where: { organizationId: tenant.organizationId, key: "ACCOUNTS_RECEIVABLE", account: { isActive: true, type: "ASSET" } },
        include: { account: { select: { id: true, code: true, name: true } } },
      }),
      tx.ledgerAccountMapping.findFirst({
        where: { organizationId: tenant.organizationId, key: "ACCOUNTS_PAYABLE", account: { isActive: true, type: "LIABILITY" } },
        include: { account: { select: { id: true, code: true, name: true } } },
      }),
    ]);

    if (!receivableMapping) throw new Error("Configure an active asset account for the ACCOUNTS_RECEIVABLE ledger mapping before reconciling.");
    if (!payableMapping) throw new Error("Configure an active liability account for the ACCOUNTS_PAYABLE ledger mapping before reconciling.");

    const [invoices, bills, receivableLines, payableLines] = await Promise.all([
      tx.salesInvoice.findMany({
        where: {
          organizationId: tenant.organizationId,
          currency,
          status: { in: [SalesInvoiceStatus.ISSUED, SalesInvoiceStatus.PARTIALLY_PAID, SalesInvoiceStatus.PAID] },
          issuedAt: { lte: asOf },
        },
        select: {
          total: true,
          allocations: {
            where: { organizationId: tenant.organizationId },
            select: {
              events: {
                where: { organizationId: tenant.organizationId, effectiveAt: { lte: asOf } },
                select: { amount: true },
              },
            },
          },
        },
      }),
      tx.supplierBill.findMany({
        where: {
          organizationId: tenant.organizationId,
          currency,
          status: SupplierBillStatus.ISSUED,
          issueDate: { lte: asOf },
        },
        select: {
          total: true,
          allocations: {
            where: { organizationId: tenant.organizationId },
            select: { amount: true, payment: { select: { paidAt: true } } },
          },
        },
      }),
      tx.journalEntryLine.findMany({
        where: {
          organizationId: tenant.organizationId,
          accountId: receivableMapping.accountId,
          journalEntry: { organizationId: tenant.organizationId, status: JournalEntryStatus.POSTED, currency, postingDate: { lte: asOf } },
        },
        select: { debit: true, credit: true },
      }),
      tx.journalEntryLine.findMany({
        where: {
          organizationId: tenant.organizationId,
          accountId: payableMapping.accountId,
          journalEntry: { organizationId: tenant.organizationId, status: JournalEntryStatus.POSTED, currency, postingDate: { lte: asOf } },
        },
        select: { debit: true, credit: true },
      }),
    ]);

    const receivables = calculateSubledgerControlBalance({
      documents: invoices.map((invoice) => ({
        total: invoice.total,
        allocations: invoice.allocations.flatMap((allocation) => allocation.events),
      })),
      ledgerLines: receivableLines,
      normalBalance: "DEBIT",
    });
    const payables = calculateSubledgerControlBalance({
      documents: bills.map((bill) => ({
        total: bill.total,
        allocations: bill.allocations
          .filter((allocation) => allocation.payment.paidAt <= asOf)
          .map((allocation) => ({ amount: allocation.amount })),
      })),
      ledgerLines: payableLines,
      normalBalance: "CREDIT",
    });

    return {
      asOf,
      currency,
      allocationHistoryCutoverAt: organization.customerAllocationEventsCutoverAt,
      accountsReceivable: { account: receivableMapping.account, ...receivables },
      accountsPayable: { account: payableMapping.account, ...payables },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
