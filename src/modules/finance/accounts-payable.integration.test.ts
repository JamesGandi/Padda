import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { createPurchaseOrder, submitPurchaseOrderForApproval } from "@/modules/procurement/purchase-orders";
import { createApprovalWorkflow, decideApprovalRequest } from "@/modules/approvals/approval-service";
import { receivePurchaseOrder } from "@/modules/procurement/goods-receipts";
import { seedStarterChartOfAccounts } from "./general-ledger";
import { getWithholdingLiabilityReconciliation } from "./withholding-reconciliation";
import { createSupplierBillDraft, createWithholdingRemittance, getWithholdingCertificate, issueSupplierBill, issueWithholdingCertificate, listAccountsPayable, listOutstandingWithholding, listWithholdingCertificates, recordSupplierPayment } from "./accounts-payable";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("accounts payable and GRNI clearing", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("matches supplier bills to received goods and posts GRNI to accounts payable", async () => {
    const suffix = randomUUID();
    const [user, approver] = await Promise.all([
      prisma.user.create({ data: { email: "ap-" + suffix + "@example.invalid" } }),
      prisma.user.create({ data: { email: "ap-approver-" + suffix + "@example.invalid" } }),
    ]);
    userIds.push(user.id, approver.id);
    const organization = await prisma.organization.create({ data: { name: "AP tenant", slug: "ap-" + suffix } });
    organizationIds.push(organization.id);
    const [requesterMembership, approverMembership] = await Promise.all([
      prisma.membership.create({ data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() } }),
    ]);
    const supplier = await prisma.supplier.create({ data: { organizationId: organization.id, code: "SUP-1", name: "Supplier One" } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, sku: "AP-PRODUCT", name: "AP product" } });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: organization.id, code: "MAIN", name: "Main warehouse" } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: requesterMembership.id, permissions: new Set([PERMISSIONS.procurementManage, PERMISSIONS.approvalsManage, PERMISSIONS.approvalsSubmit, PERMISSIONS.stockReceive, PERMISSIONS.financeManage, PERMISSIONS.financeRead, PERMISSIONS.ledgerManage, PERMISSIONS.ledgerRead]) };
    await seedStarterChartOfAccounts(tenant);
    await expect(createSupplierBillDraft(tenant, { supplierId: randomUUID(), billNumber: "BAD-DATE-1", supplierReference: "BAD-DATE-1", issueDate: "2026-02-30", dueDate: "2026-03-10", lines: [{ receiptLineId: randomUUID(), quantity: "1" }] })).rejects.toThrow("valid calendar date");
    await expect(createSupplierBillDraft(tenant, { supplierId: randomUUID(), billNumber: "BAD-DATE-2", supplierReference: "BAD-DATE-2", issueDate: "2026-12-20", dueDate: "2026-12-19", lines: [{ receiptLineId: randomUUID(), quantity: "1" }] })).rejects.toThrow("cannot be before");
    await expect(recordSupplierPayment(tenant, { supplierId: randomUUID(), paymentNumber: "BAD-PAY-DATE", amount: "1", paymentMethod: "BANK_TRANSFER", paidAt: "2026-02-30" })).rejects.toThrow("valid calendar date");
    await expect(createWithholdingRemittance(tenant, { remittanceNumber: "BAD-REM-DATE", authority: "Tax authority", paidAt: "2026-02-30", allocations: [{ supplierPaymentId: randomUUID(), amount: "1" }] })).rejects.toThrow("valid calendar date");
    const workflow = await createApprovalWorkflow(tenant, { name: "AP purchase approval", subjectType: "PURCHASE_ORDER", steps: [{ name: "Finance approval", approverMembershipId: approverMembership.id }] });
    const order = await createPurchaseOrder(tenant, { supplierId: supplier.id, orderNumber: "PO-AP-1", lines: [{ productId: product.id, quantity: "5", unitCost: "1200" }] });
    await submitPurchaseOrderForApproval(tenant, order.id);
    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { organizationId: organization.id, subjectId: order.id, workflowId: workflow.id } });
    await decideApprovalRequest({ ...tenant, userId: approver.id, membershipId: approverMembership.id, permissions: new Set([PERMISSIONS.approvalsDecide]) }, approval.id, { decision: "APPROVE" });
    const receipt = await receivePurchaseOrder(tenant, { purchaseOrderId: order.id, receiptNumber: "GRN-AP-1", warehouseId: warehouse.id, lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "5" }] });
    const receiptLine = receipt.lines[0];
    const inputTax = await prisma.taxCode.create({ data: { organizationId: organization.id, code: "INPUT-VAT", name: "Recoverable input VAT", jurisdiction: "NG", taxType: "VAT", isRecoverable: true } });
    await prisma.taxRate.create({ data: { organizationId: organization.id, taxCodeId: inputTax.id, rate: "15", effectiveFrom: new Date("2020-01-01T00:00:00.000Z") } });
    const bill = await createSupplierBillDraft(tenant, { supplierId: supplier.id, billNumber: "BILL-AP-1", supplierReference: "INV-EXT-1", issueDate: "2026-12-19", dueDate: "2027-01-18", lines: [{ receiptLineId: receiptLine.id, quantity: "5", taxCodeId: inputTax.id }] });
    expect(bill.status).toBe("DRAFT");
    expect(bill.subtotal.toString()).toBe("6000");
    expect(bill.total.toString()).toBe("6900");
    expect(bill.lines[0].taxRate.toString()).toBe("15");
    expect(bill.lines[0].taxAmount.toString()).toBe("900");
    expect(bill.lines[0].taxRecoverable).toBe(true);
    await expect(createSupplierBillDraft(tenant, { supplierId: supplier.id, billNumber: "BILL-AP-2", supplierReference: "INV-EXT-2", issueDate: "2026-12-19", lines: [{ receiptLineId: receiptLine.id, quantity: "0.1" }] })).rejects.toThrow("unbilled received quantity");
    await issueSupplierBill(tenant, bill.id);
    await expect(recordSupplierPayment(tenant, {
      supplierId: supplier.id, paymentNumber: "PAY-AP-BEFORE-BILL", amount: "100", currency: "NGN",
      paymentMethod: "BANK_TRANSFER", paidAt: "2026-12-18", allocations: [{ billId: bill.id, amount: "100" }],
    })).rejects.toThrow("Supplier payment date cannot be before the bill issue date.");
    const journal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SUPPLIER_BILL", sourceId: bill.id }, include: { lines: { include: { account: true } } } });
    expect(journal.status).toBe("POSTED");
    expect(journal.lines.find((line) => line.account.code === "2200")?.debit.toString()).toBe("6000");
    expect(journal.lines.find((line) => line.account.code === "1300")?.debit.toString()).toBe("900");
    expect(journal.lines.find((line) => line.account.code === "2000")?.credit.toString()).toBe("6900");
    expect(await listAccountsPayable(tenant)).toHaveLength(1);
    const payment = await recordSupplierPayment(tenant, { supplierId: supplier.id, paymentNumber: "PAY-AP-1", amount: "2000", currency: "NGN", paymentMethod: "BANK_TRANSFER", paidAt: "2026-12-19", allocations: [{ billId: bill.id, amount: "2000" }] });
    expect(payment.allocations).toHaveLength(1);
    const paymentJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SUPPLIER_PAYMENT", sourceId: payment.id }, include: { lines: { include: { account: true } } } });
    expect(paymentJournal.lines.find((line) => line.account.code === "2000")?.debit.toString()).toBe("2000");
    expect(paymentJournal.lines.find((line) => line.account.code === "1000")?.credit.toString()).toBe("2000");
    const outstanding = await listAccountsPayable(tenant);
    expect(outstanding).toHaveLength(1);
    expect(outstanding[0].outstandingAmount.toString()).toBe("4900");
    const withholdingCode = await prisma.taxCode.create({ data: { organizationId: organization.id, code: "WHT-10", name: "Supplier withholding", jurisdiction: "NG", taxType: "WITHHOLDING", isRecoverable: false } });
    await prisma.taxRate.create({ data: { organizationId: organization.id, taxCodeId: withholdingCode.id, rate: "10", effectiveFrom: new Date("2020-01-01T00:00:00.000Z") } });
    const withheldPayment = await recordSupplierPayment(tenant, { supplierId: supplier.id, paymentNumber: "PAY-AP-WHT", amount: "4410", currency: "NGN", paymentMethod: "BANK_TRANSFER", paidAt: "2026-12-19", withholdingTaxCodeId: withholdingCode.id, allocations: [{ billId: bill.id, amount: "4900" }] });
    expect(withheldPayment.amount.toString()).toBe("4410");
    expect(withheldPayment.withholdingBaseAmount.toString()).toBe("4900");
    expect(withheldPayment.withholdingRate.toString()).toBe("10");
    expect(withheldPayment.withholdingAmount.toString()).toBe("490");
    const certificate = await issueWithholdingCertificate(tenant, { supplierPaymentId: withheldPayment.id, certificateNumber: "WHT-CERT-AP-1" });
    expect(certificate.supplierName).toBe("Supplier One");
    expect(certificate.paymentNumber).toBe("PAY-AP-WHT");
    expect(certificate.withholdingBase.toString()).toBe("4900");
    expect(certificate.withholdingRate.toString()).toBe("10");
    expect(certificate.withholdingAmount.toString()).toBe("490");
    expect(await listWithholdingCertificates(tenant)).toHaveLength(1);
    expect((await getWithholdingCertificate(tenant, certificate.id))?.id).toBe(certificate.id);
    expect(await getWithholdingCertificate({ ...tenant, organizationId: randomUUID() }, certificate.id)).toBeNull();
    await expect(issueWithholdingCertificate(tenant, { supplierPaymentId: withheldPayment.id, certificateNumber: "WHT-CERT-AP-2" })).rejects.toThrow();
    const withholdingJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SUPPLIER_PAYMENT", sourceId: withheldPayment.id }, include: { lines: { include: { account: true } } } });
    expect(withholdingJournal.lines.find((line) => line.account.code === "2000")?.debit.toString()).toBe("4900");
    expect(withholdingJournal.lines.find((line) => line.account.code === "2500")?.credit.toString()).toBe("490");
    expect(withholdingJournal.lines.find((line) => line.account.code === "1000")?.credit.toString()).toBe("4410");
    expect(await listAccountsPayable(tenant)).toHaveLength(0);
    await expect(recordSupplierPayment(tenant, { supplierId: supplier.id, paymentNumber: "PAY-AP-WHT-2", amount: "4410", currency: "NGN", paymentMethod: "BANK_TRANSFER", paidAt: "2026-12-19", withholdingTaxCodeId: withholdingCode.id, allocations: [{ billId: bill.id, amount: "4900" }] })).rejects.toThrow("outstanding balance");
    await expect(createWithholdingRemittance(tenant, { remittanceNumber: "WHT-REM-BEFORE", authority: "Tax authority", currency: "NGN", paidAt: "2026-12-18", allocations: [{ supplierPaymentId: withheldPayment.id, amount: "100" }] })).rejects.toThrow("cannot be dated before the supplier payment");
    const partialRemittance = await createWithholdingRemittance(tenant, { remittanceNumber: "WHT-REM-1", authority: "Tax authority", currency: "NGN", paidAt: "2026-12-20", reference: "AUTH-001", allocations: [{ supplierPaymentId: withheldPayment.id, amount: "200" }] });
    expect(partialRemittance.amount.toString()).toBe("200");
    expect((await listOutstandingWithholding(tenant))[0].outstandingAmount.toString()).toBe("290");
    const remittanceJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "WITHHOLDING_REMITTANCE", sourceId: partialRemittance.id }, include: { lines: { include: { account: true } } } });
    expect(remittanceJournal.lines.find((line) => line.account.code === "2500")?.debit.toString()).toBe("200");
    expect(remittanceJournal.lines.find((line) => line.account.code === "1000")?.credit.toString()).toBe("200");
    await createWithholdingRemittance(tenant, { remittanceNumber: "WHT-REM-2", authority: "Tax authority", currency: "NGN", paidAt: "2026-12-21", allocations: [{ supplierPaymentId: withheldPayment.id, amount: "290" }] });
    expect(await listOutstandingWithholding(tenant)).toHaveLength(0);
    const withholdingReconciliation = await getWithholdingLiabilityReconciliation(tenant, { from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-31T00:00:00.000Z"), currency: "NGN" });
    expect(withholdingReconciliation.ledgerDeductions.toString()).toBe("490");
    expect(withholdingReconciliation.ledgerRemittances.toString()).toBe("490");
    expect(withholdingReconciliation.movementVariance.toString()).toBe("0");
    expect(withholdingReconciliation.closingBalanceVariance.toString()).toBe("0");
    expect(withholdingReconciliation.isReconciled).toBe(true);
    await expect(createWithholdingRemittance(tenant, { remittanceNumber: "WHT-REM-3", authority: "Tax authority", currency: "NGN", paidAt: "2026-12-22", allocations: [{ supplierPaymentId: withheldPayment.id, amount: "0.0001" }] })).rejects.toThrow("unremitted withholding balance");

    const advance = await recordSupplierPayment(tenant, { supplierId: supplier.id, paymentNumber: "PAY-AP-2", amount: "500", currency: "NGN", paymentMethod: "BANK_TRANSFER", paidAt: "2026-12-19" });
    const advanceJournal = await prisma.journalEntry.findFirstOrThrow({ where: { organizationId: organization.id, sourceType: "SUPPLIER_PAYMENT", sourceId: advance.id }, include: { lines: { include: { account: true } } } });
    expect(advanceJournal.lines.find((line) => line.account.code === "1400")?.debit.toString()).toBe("500");
    expect(advanceJournal.lines.find((line) => line.account.code === "1000")?.credit.toString()).toBe("500");
    await expect(issueSupplierBill(tenant, bill.id)).rejects.toThrow("Only draft supplier bills");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, action: "finance.supplier_bill.issued", entityId: bill.id } })).toBe(1);
  });
});