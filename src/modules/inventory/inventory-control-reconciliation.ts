import "server-only";

import { JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { calculateInventoryControlBalance } from "./inventory-control-reconciliation-calculations";

const inventoryJournalSourceTypes = [
  "GOODS_RECEIPT",
  "SALES_DISPATCH",
  "INVENTORY_OPENING_STOCK",
  "INVENTORY_INTERNAL_ISSUE",
  "STOCK_ADJUSTMENT",
  "STOCK_RECONCILIATION",
];

/**
 * Compares the immutable inventory valuation ledger with the posted GL
 * inventory balance. Source-linked inventory journals are included even if
 * the organization later changes its inventory account mapping; direct
 * journals against the currently mapped inventory account are also surfaced.
 */
export async function getInventoryControlReconciliation(
  tenant: TenantContext,
  input: { currency?: string } = {},
) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { currency: true },
    });
    if (!organization) throw new Error("Organization not found.");
    const currency = (input.currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new Error("Reconciliation currency must be a three-letter ISO currency code.");
    }

    const mapping = await tx.ledgerAccountMapping.findFirst({
      where: {
        organizationId: tenant.organizationId,
        key: "INVENTORY",
        account: { isActive: true, type: "ASSET" },
      },
      include: { account: { select: { id: true, code: true, name: true } } },
    });
    if (!mapping) {
      throw new Error("Configure an active asset account for the INVENTORY ledger mapping before reconciling.");
    }

    const [valuation, lines] = await Promise.all([
      tx.inventoryValuationEntry.aggregate({
        where: { organizationId: tenant.organizationId, currency },
        _sum: { valueDelta: true },
        _count: { _all: true },
      }),
      tx.journalEntryLine.findMany({
        where: {
          organizationId: tenant.organizationId,
          journalEntry: {
            organizationId: tenant.organizationId,
            status: JournalEntryStatus.POSTED,
            currency,
          },
          OR: [
            { accountId: mapping.accountId },
            { journalEntry: { sourceType: { in: inventoryJournalSourceTypes } } },
          ],
        },
        select: {
          accountId: true,
          debit: true,
          credit: true,
          account: { select: { type: true } },
          journalEntry: { select: { sourceType: true } },
        },
      }),
    ]);

    const inventoryLines = lines.filter((line) => (
      inventoryJournalSourceTypes.includes(line.journalEntry.sourceType ?? "")
        ? line.account.type === "ASSET"
        : line.accountId === mapping.accountId
    ));
    const result = calculateInventoryControlBalance({
      valuationEntries: valuation._count._all > 0
        ? [{ valueDelta: valuation._sum.valueDelta ?? new Prisma.Decimal(0) }]
        : [],
      valuationEntryCount: valuation._count._all,
      ledgerLines: inventoryLines,
    });

    return {
      currency,
      account: mapping.account,
      ...result,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
