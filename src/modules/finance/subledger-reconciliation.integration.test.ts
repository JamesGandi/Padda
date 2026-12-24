import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createJournalEntry, postJournalEntry, seedStarterChartOfAccounts } from "./general-ledger";
import { allocateCustomerPayment, recordCustomerPayment } from "./accounts-receivable";
import { initializeCustomerAllocationEventHistory, getCustomerAllocationEventHistoryStatus } from "./customer-allocation-event-history";
import { getSubledgerControlReconciliation } from "./subledger-reconciliation";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("historical AP/AR subledger reconciliation", () => {
  afterAll(async () => {
    for (const organizationId of organizationIds) {
      await prisma.customerPaymentAllocationEvent.deleteMany({ where: { organizationId } });
      await prisma.customerPaymentAllocation.deleteMany({ where: { organizationId } });
      await prisma.supplierPaymentAllocation.deleteMany({ where: { organizationId } });
      await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined);
    }
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("cuts over legacy AR allocations, tracks later deltas, and reconciles AP using payment effective dates", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "subledger-history-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({
      data: { name: "Subledger history tenant", slug: "subledger-history-" + suffix },
    });
    organizationIds.push(organization.id);
    const membership = await prisma.membership.create({
      data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() },
    });
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      membershipId: membership.id,
      permissions: new Set([PERMISSIONS.financeManage, PERMISSIONS.financeRead, PERMISSIONS.ledgerManage, PERMISSIONS.ledgerRead]),
    };
    await seedStarterChartOfAccounts(tenant);

    const customer = await prisma.customer.create({
      data: { organizationId: organization.id, code: "HIST-C1", name: "History customer" },
    });
    const order = await prisma.salesOrder.create({
      data: { organizationId: organization.id, customerId: customer.id, orderNumber: "HIST-SO1", currency: "NGN", subtotal: "100", total: "100" },
    });
    const invoiceDate = new Date("2026-01-01T10:00:00.000Z");
    const invoice = await prisma.salesInvoice.create({
      data: {
        organizationId: organization.id, customerId: customer.id, salesOrderId: order.id,
        invoiceNumber: "HIST-INV1", status: "ISSUED", currency: "NGN",
        issueDate: invoiceDate, dueDate: new Date("2026-02-01T00:00:00.000Z"), issuedAt: invoiceDate,
        subtotal: "100", taxTotal: "0", total: "100",
      },
    });
    await expect(recordCustomerPayment(tenant, {
      customerId: customer.id, paymentNumber: "HIST-CP-BEFORE-INVOICE", amount: "10", currency: "NGN",
      paymentMethod: "BANK_TRANSFER", receivedAt: "2025-12-31T10:00:00.000Z",
      allocations: [{ invoiceId: invoice.id, amount: "10" }],
    })).rejects.toThrow("Customer payment date cannot be before the invoice issue date.");
    const receivedAt = new Date("2026-01-10T10:00:00.000Z");
    const legacyPayment = await prisma.customerPayment.create({
      data: {
        organizationId: organization.id, customerId: customer.id, paymentNumber: "HIST-CP1",
        amount: "100", currency: "NGN", paymentMethod: "BANK_TRANSFER", receivedAt,
      },
    });
    const legacyAllocation = await prisma.customerPaymentAllocation.create({
      data: { organizationId: organization.id, paymentId: legacyPayment.id, invoiceId: invoice.id, amount: "40" },
    });

    const supplier = await prisma.supplier.create({
      data: { organizationId: organization.id, code: "HIST-S1", name: "History supplier" },
    });
    const billDate = new Date("2026-01-01T00:00:00.000Z");
    const bill = await prisma.supplierBill.create({
      data: {
        organizationId: organization.id, supplierId: supplier.id, billNumber: "HIST-BILL1",
        supplierReference: "HIST-EXT1", status: "ISSUED", currency: "NGN",
        issueDate: billDate, issuedAt: billDate, subtotal: "200", taxTotal: "0", total: "200",
      },
    });
    const supplierPayment = await prisma.supplierPayment.create({
      data: {
        organizationId: organization.id, supplierId: supplier.id, paymentNumber: "HIST-SP1",
        amount: "50", currency: "NGN", paymentMethod: "BANK_TRANSFER", paidAt: receivedAt,
      },
    });
    await prisma.supplierPaymentAllocation.create({
      data: { organizationId: organization.id, paymentId: supplierPayment.id, billId: bill.id, amount: "50" },
    });

    const account = async (code: string) => prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: organization.id, code } });
    const [ar, revenue, cash, advances, grni, ap] = await Promise.all([
      account("1100"), account("4000"), account("1000"), account("2300"), account("2200"), account("2000"),
    ]);
    const journals = [
      {
        journalNumber: "HIST-AR-INVOICE", postingDate: "2026-01-01", description: "Historical invoice",
        lines: [{ accountId: ar.id, debit: "100" }, { accountId: revenue.id, credit: "100" }],
      },
      {
        journalNumber: "HIST-AR-RECEIPT", postingDate: "2026-01-10", description: "Historical customer receipt",
        lines: [{ accountId: cash.id, debit: "100" }, { accountId: ar.id, credit: "40" }, { accountId: advances.id, credit: "60" }],
      },
      {
        journalNumber: "HIST-AP-BILL", postingDate: "2026-01-01", description: "Historical supplier bill",
        lines: [{ accountId: grni.id, debit: "200" }, { accountId: ap.id, credit: "200" }],
      },
      {
        journalNumber: "HIST-AP-PAYMENT", postingDate: "2026-01-10", description: "Historical supplier payment",
        lines: [{ accountId: ap.id, debit: "50" }, { accountId: cash.id, credit: "50" }],
      },
    ];
    for (const journal of journals) {
      const draft = await createJournalEntry(tenant, { ...journal, currency: "NGN" });
      await postJournalEntry(tenant, draft.id);
    }

    await expect(getSubledgerControlReconciliation(tenant, { asOf: new Date() }))
      .rejects.toThrow("Initialize immutable customer allocation event history");

    const initialized = await initializeCustomerAllocationEventHistory(tenant);
    expect(initialized.baselineEventCount).toBe(1);
    expect(initialized.baselineAmountsByCurrency.NGN).toBe("40");
    expect(initialized.verifiedAllocationCount).toBe(0);
    expect(await prisma.customerPaymentAllocationEvent.count({ where: { organizationId: organization.id } })).toBe(1);
    const coverage = await getCustomerAllocationEventHistoryStatus(tenant);
    expect(coverage.customerAllocationEventsCutoverAt?.toISOString()).toBe(initialized.cutoverAt.toISOString());

    await expect(initializeCustomerAllocationEventHistory(tenant))
      .rejects.toThrow("already been initialized");

    await allocateCustomerPayment(tenant, {
      paymentId: legacyPayment.id,
      applicationId: "hist-apply-00000001",
      allocations: [{ invoiceId: invoice.id, amount: "20" }],
    });
    await expect(recordCustomerPayment(tenant, {
      customerId: customer.id, paymentNumber: "HIST-CP-BACKDATED", amount: "10", currency: "NGN",
      paymentMethod: "BANK_TRANSFER", receivedAt: "2026-01-11T10:00:00.000Z",
      allocations: [{ invoiceId: invoice.id, amount: "10" }],
    })).rejects.toThrow("cannot be backdated before the immutable allocation-history cutover date");

    const events = await prisma.customerPaymentAllocationEvent.findMany({
      where: { organizationId: organization.id, allocationId: legacyAllocation.id },
      orderBy: { effectiveAt: "asc" },
    });
    expect(events.map((event) => event.amount.toString())).toEqual(["40", "20"]);
    expect(events[0].sourceType).toBe("LEGACY_BASELINE");
    expect(events[1].sourceType).toBe("CUSTOMER_PAYMENT_ALLOCATION");

    const report = await getSubledgerControlReconciliation(tenant, { asOf: new Date() });
    expect(report.accountsReceivable.subledgerBalance.toString()).toBe("40");
    expect(report.accountsReceivable.ledgerBalance.toString()).toBe("40");
    expect(report.accountsReceivable.variance.toString()).toBe("0");
    expect(report.accountsReceivable.isReconciled).toBe(true);
    expect(report.accountsPayable.subledgerBalance.toString()).toBe("150");
    expect(report.accountsPayable.ledgerBalance.toString()).toBe("150");
    expect(report.accountsPayable.variance.toString()).toBe("0");
    expect(report.accountsPayable.isReconciled).toBe(true);
    expect(report.allocationHistoryCutoverAt?.toISOString()).toBe(initialized.cutoverAt.toISOString());

    const beforeCutover = new Date(initialized.cutoverAt);
    beforeCutover.setUTCDate(beforeCutover.getUTCDate() - 1);
    await expect(getSubledgerControlReconciliation(tenant, { asOf: beforeCutover }))
      .rejects.toThrow(/Earlier customer allocation balances cannot be reconstructed reliably/);
  });
});
