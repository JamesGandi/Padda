import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { InventoryCostingMethod, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import { postValuedStockMovement, postValuedStockReconciliation, postValuedStockTransfer } from "./valuation-posting";
import { listInventoryValuationSummary } from "./valuation-report";
import { getInventoryControlReconciliation } from "./inventory-control-reconciliation";
import { createJournalEntry, postJournalEntry, seedStarterChartOfAccounts } from "@/modules/finance/general-ledger";
import type { TenantContext } from "@/lib/tenant";

const organizationIds: string[] = [];
const userIds: string[] = [];
let organizationId = "";
let userId = "";
let tenant: TenantContext;
let productId = "";
let sourceWarehouseId = "";
let destinationWarehouseId = "";

async function seed(method: InventoryCostingMethod) {
  const fixtureId = randomUUID();
  const user = await prisma.user.create({ data: { email: `inventory-test-${fixtureId}@example.invalid` } });
  const organization = await prisma.organization.create({
    data: { name: "Inventory integration test", slug: `inventory-test-${fixtureId}`, defaultCostingMethod: method },
  });
  const membership = await prisma.membership.create({
    data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() },
  });
  const product = await prisma.product.create({
    data: { organizationId: organization.id, sku: "TEST-001", name: "Test item", costingMethod: method },
  });
  const [source, destination] = await Promise.all([
    prisma.warehouse.create({ data: { organizationId: organization.id, code: "SRC", name: "Source" } }),
    prisma.warehouse.create({ data: { organizationId: organization.id, code: "DST", name: "Destination" } }),
  ]);
  organizationId = organization.id;
  organizationIds.push(organization.id);
  userId = user.id;
  userIds.push(user.id);
  productId = product.id;
  sourceWarehouseId = source.id;
  destinationWarehouseId = destination.id;
  tenant = {
    organizationId: organization.id,
    organizationName: organization.name,
    organizationSlug: organization.slug,
    userId: user.id,
    membershipId: membership.id,
    permissions: new Set(Object.values(PERMISSIONS)),
  };
  await seedStarterChartOfAccounts(tenant);
}

describe("inventory valuation database integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } });
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("posts a FIFO receipt, transfer and issue with matching quantity and value", async () => {
    await seed(InventoryCostingMethod.FIFO);
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "10", unitCost: "12.50",
      reference: "OPENING-TEST",
    });
    await postValuedStockTransfer(tenant, {
      productId, sourceWarehouseId, destinationWarehouseId, quantity: "4",
    });
    await postValuedStockMovement(tenant, {
      productId, warehouseId: destinationWarehouseId, type: "ISSUE", quantity: "1",
    });

    const [sourceLayer, destinationLayer, entries] = await Promise.all([
      prisma.inventoryCostLayer.findMany({ where: { organizationId, warehouseId: sourceWarehouseId } }),
      prisma.inventoryCostLayer.findMany({ where: { organizationId, warehouseId: destinationWarehouseId } }),
      prisma.inventoryValuationEntry.findMany({ where: { organizationId }, orderBy: { postedAt: "asc" } }),
    ]);
    expect(sourceLayer.reduce((sum, layer) => sum.plus(layer.remainingQuantity), new Prisma.Decimal(0)).toString()).toBe("6");
    expect(destinationLayer.reduce((sum, layer) => sum.plus(layer.remainingQuantity), new Prisma.Decimal(0)).toString()).toBe("3");
    expect(entries.reduce((sum, entry) => sum.plus(entry.quantityDelta), new Prisma.Decimal(0)).toString()).toBe("9");
    expect(entries.reduce((sum, entry) => sum.plus(entry.valueDelta), new Prisma.Decimal(0)).toString()).toBe("112.5");
    expect(await prisma.inventoryCostAllocation.count({ where: { organizationId } })).toBe(2);
    const manualJournals = await prisma.journalEntry.findMany({ where: { organizationId, sourceType: { in: ["INVENTORY_OPENING_STOCK", "INVENTORY_INTERNAL_ISSUE"] } }, include: { lines: { include: { account: true } } } });
    expect(manualJournals).toHaveLength(2);
    const openingJournal = manualJournals.find((journal) => journal.sourceType === "INVENTORY_OPENING_STOCK");
    expect(openingJournal?.lines.find((line) => line.account.code === "1200")?.debit.toString()).toBe("125");
    expect(openingJournal?.lines.find((line) => line.account.code === "3200")?.credit.toString()).toBe("125");
    const issueJournal = manualJournals.find((journal) => journal.sourceType === "INVENTORY_INTERNAL_ISSUE");
    expect(issueJournal?.lines.find((line) => line.account.code === "6000")?.debit.toString()).toBe("12.5");
    expect(issueJournal?.lines.find((line) => line.account.code === "1200")?.credit.toString()).toBe("12.5");
    const report = await listInventoryValuationSummary(tenant);
    expect(report.rows).toHaveLength(2);
    expect(report.rows.reduce((sum, row) => sum.plus(row.carryingValue ?? 0), new Prisma.Decimal(0)).toString()).toBe("112.5");
    const reconciliation = await getInventoryControlReconciliation(tenant);
    expect(reconciliation.valuationEntryCount).toBe(4);
    expect(reconciliation.subledgerBalance.toString()).toBe("112.5");
    expect(reconciliation.ledgerBalance.toString()).toBe("112.5");
    expect(reconciliation.variance.toString()).toBe("0");
    expect(reconciliation.isReconciled).toBe(true);
  });


  it("surfaces manual postings to the inventory control account as a reconciliation variance", async () => {
    await seed(InventoryCostingMethod.FIFO);
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE",
      quantity: "10", unitCost: "10",
    });
    const [inventoryAccount, cashAccount] = await Promise.all([
      prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId, code: "1200" } }),
      prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId, code: "1000" } }),
    ]);
    const draft = await createJournalEntry(tenant, {
      journalNumber: "MANUAL-INV-ADJUSTMENT",
      postingDate: new Date().toISOString().slice(0, 10),
      description: "Manual inventory control posting",
      lines: [
        { accountId: inventoryAccount.id, debit: "5" },
        { accountId: cashAccount.id, credit: "5" },
      ],
    });
    await postJournalEntry(tenant, draft.id);
    const reconciliation = await getInventoryControlReconciliation(tenant);
    expect(reconciliation.subledgerBalance.toString()).toBe("100");
    expect(reconciliation.ledgerBalance.toString()).toBe("105");
    expect(reconciliation.variance.toString()).toBe("-5");
    expect(reconciliation.isReconciled).toBe(false);
  });

  it("rejects invalid movement types, unit costs and timestamps before writing stock", async () => {
    await seed(InventoryCostingMethod.FIFO);
    const before = await prisma.stockMovement.count({ where: { organizationId } });
    await expect(postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "RECEIPT", quantity: "1", unitCost: "10" })).rejects.toThrow("Opening stock receipts must use the dedicated opening-stock workflow.");

    await expect(postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "UNKNOWN" as "RECEIPT",
      quantity: "1", unitCost: "10",
    })).rejects.toThrow("Unsupported valued stock movement type.");

    await expect(postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE",
      quantity: "1", unitCost: "not-a-number",
    })).rejects.toThrow("Unit cost must be a valid decimal.");

    await expect(postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE",
      quantity: "1", unitCost: "10", occurredAt: new Date("invalid"),
    })).rejects.toThrow("Stock movement date must be a valid date.");

    await expect(postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE",
      quantity: "not-a-number", unitCost: "10",
    })).rejects.toThrow("Quantity must be a valid decimal.");

    await expect(postValuedStockTransfer(tenant, {
      productId, sourceWarehouseId, destinationWarehouseId, quantity: "NaN",
    })).rejects.toThrow("Transfer quantity must be a valid decimal.");

    await expect(postValuedStockTransfer(tenant, {
      productId, sourceWarehouseId, destinationWarehouseId, quantity: "1",
      occurredAt: new Date("invalid"),
    })).rejects.toThrow("Stock movement date must be a valid date.");

    await expect(postValuedStockReconciliation(tenant, {
      productId, warehouseId: sourceWarehouseId, countedQuantity: "invalid",
    })).rejects.toThrow("Counted quantity must be a valid decimal.");

    await expect(postValuedStockReconciliation(tenant, {
      productId, warehouseId: sourceWarehouseId, countedQuantity: "0",
      surplusUnitCost: "invalid",
    })).rejects.toThrow("Surplus unit cost must be a valid decimal.");

    expect(await prisma.stockMovement.count({ where: { organizationId } })).toBe(before);
    expect(await prisma.inventoryValuationEntry.count({ where: { organizationId } })).toBe(0);
  });

  it("consumes FIFO layers by stock movement date when receipts are entered out of order", async () => {
    await seed(InventoryCostingMethod.FIFO);
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "5", unitCost: "20",
      reference: "FIFO-LATER", occurredAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "5", unitCost: "10",
      reference: "FIFO-EARLIER", occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "ISSUE", quantity: "5",
      occurredAt: new Date("2026-02-02T00:00:00.000Z"),
    });

    const allocations = await prisma.inventoryCostAllocation.findMany({
      where: { organizationId },
      include: { costLayer: { include: { sourceMovement: true } } },
    });
    expect(allocations).toHaveLength(1);
    expect(allocations[0].unitCost.toString()).toBe("10");
    expect(allocations[0].costLayer.sourceMovement.reference).toBe("FIFO-EARLIER");
  });

  it("keeps weighted-average value consistent through receipt, transfer and issue", async () => {
    await seed(InventoryCostingMethod.WEIGHTED_AVERAGE);
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "10", unitCost: "10",
    });
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "10", unitCost: "20",
    });
    await postValuedStockTransfer(tenant, {
      productId, sourceWarehouseId, destinationWarehouseId, quantity: "5",
    });
    await postValuedStockMovement(tenant, {
      productId, warehouseId: destinationWarehouseId, type: "ISSUE", quantity: "2",
    });

    const balances = await prisma.movingAverageBalance.findMany({ where: { organizationId } });
    const totalQuantity = balances.reduce((sum, balance) => sum.plus(balance.quantityOnHand), new Prisma.Decimal(0));
    const totalValue = balances.reduce((sum, balance) => sum.plus(balance.inventoryValue), new Prisma.Decimal(0));
    expect(totalQuantity.toString()).toBe("18");
    expect(totalValue.toString()).toBe("270");
    const report = await listInventoryValuationSummary(tenant);
    expect(report.rows).toHaveLength(2);
    expect(report.rows.reduce((sum, row) => sum.plus(row.carryingValue ?? 0), new Prisma.Decimal(0)).toString()).toBe("270");
    const internalIssue = await prisma.journalEntry.findFirst({ where: { organizationId, sourceType: "INVENTORY_INTERNAL_ISSUE" }, include: { lines: { include: { account: true } } } });
    expect(internalIssue?.lines.find((line) => line.account.code === "6000")?.debit.toString()).toBe("30");
    expect(internalIssue?.lines.find((line) => line.account.code === "1200")?.credit.toString()).toBe("30");
  });

  it("posts inventory adjustments and physical count variances to the general ledger", async () => {
    await seed(InventoryCostingMethod.WEIGHTED_AVERAGE);
    await seedStarterChartOfAccounts(tenant);
    await postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "10", unitCost: "10" });
    await postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "ADJUSTMENT_IN", quantity: "2", unitCost: "10" });
    await postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "ADJUSTMENT_OUT", quantity: "1" });
    await postValuedStockReconciliation(tenant, { productId, warehouseId: sourceWarehouseId, countedQuantity: "10" });
    const journals = await prisma.journalEntry.findMany({
      where: { organizationId, status: "POSTED", sourceType: { in: ["STOCK_ADJUSTMENT", "STOCK_RECONCILIATION"] } },
      include: { lines: { include: { account: true } } },
    });
    expect(journals).toHaveLength(3);
    const balances = new Map<string, Prisma.Decimal>();
    for (const journal of journals) {
      const debit = journal.lines.reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0));
      const credit = journal.lines.reduce((sum, line) => sum.plus(line.credit), new Prisma.Decimal(0));
      expect(debit.equals(credit)).toBe(true);
      for (const line of journal.lines) {
        const previous = balances.get(line.account.code) ?? new Prisma.Decimal(0);
        balances.set(line.account.code, previous.plus(line.debit).minus(line.credit));
      }
    }
    expect(balances.get("1200")?.toString()).toBe("0");
    expect(balances.get("4100")?.toString()).toBe("-20");
    expect(balances.get("5100")?.toString()).toBe("20");
  });

  it("posts FIFO inventory adjustment shortages to the ledger", async () => {
    await seed(InventoryCostingMethod.FIFO);
    await seedStarterChartOfAccounts(tenant);
    await postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE", quantity: "5", unitCost: "8" });
    await postValuedStockMovement(tenant, { productId, warehouseId: sourceWarehouseId, type: "ADJUSTMENT_OUT", quantity: "1" });
    const journal = await prisma.journalEntry.findFirst({ where: { organizationId, sourceType: "STOCK_ADJUSTMENT" }, include: { lines: { include: { account: true } } } });
    expect(journal).not.toBeNull();
    expect(journal?.lines.find((line) => line.account.code === "5100")?.debit.toString()).toBe("8");
    expect(journal?.lines.find((line) => line.account.code === "1200")?.credit.toString()).toBe("8");
  });

  it("posts FIFO opening stock and adjustment gains to the inventory control account", async () => {
    await seed(InventoryCostingMethod.FIFO);
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "RECEIPT", receiptPurpose: "OPENING_BALANCE",
      quantity: "5", unitCost: "8",
    });
    await postValuedStockMovement(tenant, {
      productId, warehouseId: sourceWarehouseId, type: "ADJUSTMENT_IN",
      quantity: "2", unitCost: "8",
    });

    const journals = await prisma.journalEntry.findMany({
      where: { organizationId, status: "POSTED", sourceType: { in: ["INVENTORY_OPENING_STOCK", "STOCK_ADJUSTMENT"] } },
      include: { lines: { include: { account: true } } },
    });
    expect(journals).toHaveLength(2);
    const opening = journals.find((journal) => journal.sourceType === "INVENTORY_OPENING_STOCK");
    expect(opening?.lines.find((line) => line.account.code === "1200")?.debit.toString()).toBe("40");
    expect(opening?.lines.find((line) => line.account.code === "3200")?.credit.toString()).toBe("40");
    const gain = journals.find((journal) => journal.sourceType === "STOCK_ADJUSTMENT");
    expect(gain?.lines.find((line) => line.account.code === "1200")?.debit.toString()).toBe("16");
    expect(gain?.lines.find((line) => line.account.code === "4100")?.credit.toString()).toBe("16");

    const reconciliation = await getInventoryControlReconciliation(tenant);
    expect(reconciliation.subledgerBalance.toString()).toBe("56");
    expect(reconciliation.ledgerBalance.toString()).toBe("56");
    expect(reconciliation.variance.toString()).toBe("0");
    expect(reconciliation.isReconciled).toBe(true);
  });
});
