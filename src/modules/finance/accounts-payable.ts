import { Prisma, SupplierBillStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { postOperationalJournal } from "@/modules/finance/general-ledger";
import { calculateTax } from "@/modules/finance/tax-calculations";

export type CreateSupplierBillInput = {
  supplierId: string;
  billNumber: string;
  supplierReference: string;
  currency?: string;
  issueDate: string;
  dueDate?: string;
  taxTotal?: string;
  lines: Array<{ receiptLineId: string; quantity: string; taxCodeId?: string }>;
};

function parseDateOnly(value: string, label: string): Date {
  const date = new Date(value + "T00:00:00.000Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(label + " must be a valid calendar date in YYYY-MM-DD format.");
  }
  return date;
}

function positiveAmount(value: string, label: string, allowZero = false) {
  let amount: Prisma.Decimal;
  try { amount = new Prisma.Decimal(value); } catch { throw new Error(label + " must be a valid amount."); }
  if (!amount.isFinite() || (allowZero ? amount.lt(0) : amount.lte(0)) || amount.decimalPlaces() > 4) {
    throw new Error(label + (allowZero ? " must be non-negative" : " must be positive") + " with no more than four decimal places.");
  }
  return amount;
}

async function withRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034" || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

/** Creates a supplier bill draft matched only to received goods from the same supplier. */
export async function createSupplierBillDraft(tenant: TenantContext, input: CreateSupplierBillInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const billNumber = input.billNumber.trim().toUpperCase();
  const supplierReference = input.supplierReference.trim();
  if (!billNumber || billNumber.length > 64 || !supplierReference || supplierReference.length > 100) throw new Error("Bill number and supplier reference are required and must be within their length limits.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("A supplier bill must contain between 1 and 100 received-goods lines.");
  if (new Set(input.lines.map((line) => line.receiptLineId)).size !== input.lines.length) throw new Error("A receipt line may appear only once on a supplier bill.");
  const issueDate = parseDateOnly(input.issueDate, "Supplier bill issue date");
  const dueDate = input.dueDate ? parseDateOnly(input.dueDate, "Supplier bill due date") : null;
  if (dueDate && dueDate < issueDate) throw new Error("Supplier bill due date cannot be before its issue date.");
  const taxTotal = positiveAmount(input.taxTotal ?? "0", "Input tax", true);
  const requested = input.lines.map((line) => ({ receiptLineId: line.receiptLineId, quantity: positiveAmount(line.quantity, "Bill quantity"), taxCodeId: line.taxCodeId?.trim() || undefined }));
  if (requested.some((line) => line.taxCodeId) && taxTotal.gt(0)) throw new Error("Use configured tax codes or a manual input-tax total, not both.");
  return withRetry(() => prisma.$transaction(async (tx) => {
    const [supplier, organization, receiptLines] = await Promise.all([
      tx.supplier.findFirst({ where: { id: input.supplierId, organizationId: tenant.organizationId, isActive: true } }),
      tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
      tx.purchaseOrderReceiptLine.findMany({ where: { organizationId: tenant.organizationId, id: { in: requested.map((line) => line.receiptLineId) } }, include: { receipt: { include: { purchaseOrder: { select: { supplierId: true, currency: true } } } } } }),
    ]);
    if (!supplier || !organization) throw new Error("Active supplier or organization not found.");
    if (receiptLines.length !== requested.length) throw new Error("One or more goods receipt lines were not found in this organization.");
    const currency = (input.currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO currency code.");
    const receiptById = new Map(receiptLines.map((line) => [line.id, line]));
    let subtotal = new Prisma.Decimal(0);
    const billLines = [];
    for (const item of requested) {
      const receiptLine = receiptById.get(item.receiptLineId)!;
      if (receiptLine.receipt.purchaseOrder.supplierId !== supplier.id) throw new Error("Every receipt line must belong to a purchase order for this supplier.");
      if (receiptLine.receipt.purchaseOrder.currency !== currency) throw new Error("Supplier bill and purchase order currencies must match.");
      const prior = await tx.supplierBillLine.aggregate({ where: { organizationId: tenant.organizationId, receiptLineId: receiptLine.id, bill: { status: { not: SupplierBillStatus.VOID } } }, _sum: { quantity: true } });
      const remaining = receiptLine.quantity.minus(prior._sum.quantity ?? new Prisma.Decimal(0));
      if (item.quantity.gt(remaining)) throw new Error("Supplier bill quantity exceeds the unbilled received quantity.");
      const lineSubtotal = item.quantity.mul(receiptLine.unitCost);
      subtotal = subtotal.plus(lineSubtotal);
      let taxRate = new Prisma.Decimal(0);
      let taxAmount = new Prisma.Decimal(0);
      let taxRecoverable = false;
      if (item.taxCodeId) {
        const code = await tx.taxCode.findFirst({ where: { id: item.taxCodeId, organizationId: tenant.organizationId, isActive: true }, select: { id: true, isRecoverable: true, taxType: true } });
        if (!code) throw new Error("Active tax code not found in this organization.");
        if (code.taxType === "WITHHOLDING") throw new Error("Withholding tax cannot be applied as supplier input tax; use the withholding workflow.");
        const rates = await tx.taxRate.findMany({ where: { organizationId: tenant.organizationId, taxCodeId: code.id, effectiveFrom: { lte: issueDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: issueDate } }] }, orderBy: { effectiveFrom: "desc" }, take: 2 });
        if (rates.length !== 1) throw new Error(rates.length ? "Tax configuration contains overlapping effective rates." : "No tax rate is effective for the supplier bill date.");
        const calculated = calculateTax({ amount: lineSubtotal.toString(), rate: rates[0].rate.toString() });
        taxRate = rates[0].rate;
        taxAmount = calculated.tax;
        taxRecoverable = code.isRecoverable;
      }
      billLines.push({ organizationId: tenant.organizationId, receiptLineId: receiptLine.id, description: "Received goods", quantity: item.quantity, unitPrice: receiptLine.unitCost, subtotal: lineSubtotal, taxCodeId: item.taxCodeId ?? null, taxRate, taxAmount, taxRecoverable });
    }
    const configuredTaxTotal = billLines.reduce((sum, line) => sum.plus(line.taxAmount), new Prisma.Decimal(0));
    const effectiveTaxTotal = taxTotal.plus(configuredTaxTotal);
    const bill = await tx.supplierBill.create({ data: { organizationId: tenant.organizationId, supplierId: supplier.id, billNumber, supplierReference, currency, issueDate, dueDate, subtotal, taxTotal: effectiveTaxTotal, total: subtotal.plus(effectiveTaxTotal) } });
    await tx.supplierBillLine.createMany({ data: billLines.map((line) => ({ ...line, billId: bill.id })) });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.supplier_bill.draft_created", entityType: "SupplierBill", entityId: bill.id, metadata: { billNumber, supplierId: supplier.id, supplierReference, subtotal: subtotal.toString(), taxTotal: taxTotal.toString(), currency } } });
    return tx.supplierBill.findUniqueOrThrow({ where: { id: bill.id }, include: { lines: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}

/** Issues a matched supplier bill and clears GRNI into accounts payable atomically. */
export async function issueSupplierBill(tenant: TenantContext, billId: string) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  return withRetry(() => prisma.$transaction(async (tx) => {
    const bill = await tx.supplierBill.findFirst({ where: { id: billId, organizationId: tenant.organizationId }, include: { lines: { include: { receiptLine: true } }, supplier: { select: { id: true, name: true } } } });
    if (!bill) throw new Error("Supplier bill not found.");
    if (bill.status !== SupplierBillStatus.DRAFT) throw new Error("Only draft supplier bills can be issued.");
    const matchedValue = bill.lines.reduce((sum, line) => sum.plus(line.subtotal), new Prisma.Decimal(0));
    if (!matchedValue.equals(bill.subtotal)) throw new Error("Supplier bill lines do not reconcile to the bill subtotal.");
    const issuedAt = new Date();
    const updated = await tx.supplierBill.update({ where: { id: bill.id }, data: { status: SupplierBillStatus.ISSUED, issuedAt } });
    const configuredLineTax = bill.lines.reduce((sum, line) => sum.plus(line.taxAmount), new Prisma.Decimal(0));
    const recoverableConfiguredTax = bill.lines.reduce((sum, line) => sum.plus(line.taxRecoverable ? line.taxAmount : 0), new Prisma.Decimal(0));
    const nonrecoverableConfiguredTax = bill.lines.reduce((sum, line) => sum.plus(line.taxRecoverable ? 0 : line.taxAmount), new Prisma.Decimal(0));
    const recoverableTax = recoverableConfiguredTax.plus(bill.taxTotal.minus(configuredLineTax));
    const journalLines = [
      { accountCode: "2200", mappingKey: "GOODS_RECEIVED_NOT_INVOICED", debit: bill.subtotal, description: "Clear goods received not invoiced" },
      ...(nonrecoverableConfiguredTax.gt(0) ? [{ accountCode: "1200", mappingKey: "INVENTORY", debit: nonrecoverableConfiguredTax, description: "Capitalize non-recoverable purchase tax into inventory" }] : []),
      ...(recoverableTax.gt(0) ? [{ accountCode: "1300", mappingKey: "INPUT_TAX_RECOVERABLE", debit: recoverableTax, description: "Recoverable input tax" }] : []),
      { accountCode: "2000", mappingKey: "ACCOUNTS_PAYABLE", credit: bill.total, description: "Supplier payable" },
    ];
    await postOperationalJournal(tx, tenant, { journalNumber: ("SB-" + bill.id).slice(0, 64), sourceType: "SUPPLIER_BILL", sourceId: bill.id, description: "Supplier bill " + bill.billNumber + " — " + bill.supplier.name, postingDate: bill.issueDate ?? issuedAt, currency: bill.currency, lines: journalLines });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.supplier_bill.issued", entityType: "SupplierBill", entityId: bill.id, metadata: { billNumber: bill.billNumber, supplierId: bill.supplierId, total: bill.total.toString(), currency: bill.currency } } });
    return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}

export type RecordSupplierPaymentInput = {
  supplierId: string;
  paymentNumber: string;
  amount: string;
  currency?: string;
  paymentMethod: string;
  reference?: string;
  paidAt: string;
  notes?: string;
  allocations?: Array<{ billId: string; amount: string }>;
  withholdingTaxCodeId?: string;
};

/** Records a supplier payment, allocates it to issued bills and posts AP/cash/advance entries atomically. */
export async function recordSupplierPayment(tenant: TenantContext, input: RecordSupplierPaymentInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const paymentNumber = input.paymentNumber.trim().toUpperCase();
  const paymentMethod = input.paymentMethod.trim();
  const paidAt = parseDateOnly(input.paidAt, "Supplier payment date");
  const amount = positiveAmount(input.amount, "Payment amount");
  if (!paymentNumber || paymentNumber.length > 64 || !paymentMethod || paymentMethod.length > 40) throw new Error("Payment number and method are required and must be within their length limits.");
  const allocations = input.allocations ?? [];
  if (allocations.length > 100 || new Set(allocations.map((item) => item.billId)).size !== allocations.length) throw new Error("A bill may be allocated only once per payment, with at most 100 allocations.");
  const requested = allocations.map((item) => ({ billId: item.billId, amount: positiveAmount(item.amount, "Allocation amount") }));
  const allocatedTotal = requested.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  const withholdingTaxCodeId = input.withholdingTaxCodeId?.trim() || undefined;
  if (!withholdingTaxCodeId && allocatedTotal.gt(amount)) throw new Error("Allocations cannot exceed the payment amount.");
  if (withholdingTaxCodeId && (allocatedTotal.isZero() || requested.length === 0)) throw new Error("Withholding can only be deducted from a payment allocated to supplier bills.");
  const unallocated = withholdingTaxCodeId ? new Prisma.Decimal(0) : amount.minus(allocatedTotal);
  return withRetry(() => prisma.$transaction(async (tx) => {
    const [supplier, organization] = await Promise.all([
      tx.supplier.findFirst({ where: { id: input.supplierId, organizationId: tenant.organizationId, isActive: true } }),
      tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
    ]);
    if (!supplier || !organization) throw new Error("Active supplier or organization not found.");
    const currency = (input.currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO currency code.");
    let withholdingRate = new Prisma.Decimal(0);
    let withholdingAmount = new Prisma.Decimal(0);
    if (withholdingTaxCodeId) {
      const code = await tx.taxCode.findFirst({ where: { id: withholdingTaxCodeId, organizationId: tenant.organizationId, isActive: true }, select: { id: true, taxType: true } });
      if (!code || code.taxType !== "WITHHOLDING") throw new Error("Select an active withholding tax code belonging to this organization.");
      const rates = await tx.taxRate.findMany({ where: { organizationId: tenant.organizationId, taxCodeId: code.id, effectiveFrom: { lte: paidAt }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: paidAt } }] }, orderBy: { effectiveFrom: "desc" }, take: 2 });
      if (rates.length !== 1) throw new Error(rates.length ? "Withholding configuration contains overlapping effective rates." : "No withholding rate is effective for the payment date.");
      withholdingRate = rates[0].rate;
      withholdingAmount = calculateTax({ amount: allocatedTotal.toString(), rate: withholdingRate.toString() }).tax;
      const expectedCashPayment = allocatedTotal.minus(withholdingAmount);
      if (!amount.equals(expectedCashPayment)) throw new Error("Cash payment must equal the allocated bill amount less withholding (" + expectedCashPayment.toFixed(4) + ").");
    }
    const payment = await tx.supplierPayment.create({ data: { organizationId: tenant.organizationId, supplierId: supplier.id, paymentNumber, amount, currency, paymentMethod, reference: input.reference?.trim() || null, paidAt, notes: input.notes?.trim() || null, withholdingTaxCodeId: withholdingTaxCodeId ?? null, withholdingBaseAmount: withholdingTaxCodeId ? allocatedTotal : new Prisma.Decimal(0), withholdingRate, withholdingAmount } });
    for (const item of requested) {
      const bill = await tx.supplierBill.findFirst({ where: { id: item.billId, organizationId: tenant.organizationId, supplierId: supplier.id, status: SupplierBillStatus.ISSUED } });
      if (!bill) throw new Error("Every allocation must target an issued bill belonging to this supplier.");
      if (bill.issueDate && paidAt.toISOString().slice(0, 10) < bill.issueDate.toISOString().slice(0, 10)) {
        throw new Error("Supplier payment date cannot be before the bill issue date.");
      }
      if (bill.currency !== currency) throw new Error("Supplier payment and bill currencies must match.");
      const prior = await tx.supplierPaymentAllocation.aggregate({ where: { organizationId: tenant.organizationId, billId: bill.id }, _sum: { amount: true } });
      const outstanding = bill.total.minus(prior._sum.amount ?? new Prisma.Decimal(0));
      if (item.amount.gt(outstanding)) throw new Error("Allocation exceeds the supplier bill outstanding balance.");
      await tx.supplierPaymentAllocation.create({ data: { organizationId: tenant.organizationId, paymentId: payment.id, billId: bill.id, amount: item.amount } });
    }
    const journalLines = [
      ...(allocatedTotal.gt(0) ? [{ accountCode: "2000", mappingKey: "ACCOUNTS_PAYABLE", debit: allocatedTotal, description: "Settle supplier bills" }] : []),
      ...(unallocated.gt(0) ? [{ accountCode: "1400", mappingKey: "SUPPLIER_ADVANCES", debit: unallocated, description: "Unallocated supplier advance" }] : []),
      ...(withholdingAmount.gt(0) ? [{ accountCode: "2500", mappingKey: "WITHHOLDING_TAX_PAYABLE", credit: withholdingAmount, description: "Supplier withholding tax payable" }] : []),
      { accountCode: "1000", mappingKey: "CASH", credit: amount, description: "Net supplier payment from cash or bank" },
    ];
    await postOperationalJournal(tx, tenant, { journalNumber: ("SP-" + payment.id).slice(0, 64), sourceType: "SUPPLIER_PAYMENT", sourceId: payment.id, description: "Supplier payment " + payment.paymentNumber + " — " + supplier.name, postingDate: paidAt, currency, lines: journalLines });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.supplier_payment.recorded", entityType: "SupplierPayment", entityId: payment.id, metadata: { paymentNumber, supplierId: supplier.id, amount: amount.toString(), allocated: allocatedTotal.toString(), unallocated: unallocated.toString(), withholdingTaxCodeId: withholdingTaxCodeId ?? null, withholdingBaseAmount: allocatedTotal.toString(), withholdingRate: withholdingRate.toString(), withholdingAmount: withholdingAmount.toString(), currency } } });
    return tx.supplierPayment.findUniqueOrThrow({ where: { id: payment.id }, include: { allocations: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}


export type CreateWithholdingRemittanceInput = {
  remittanceNumber: string;
  authority: string;
  currency?: string;
  paidAt: string;
  reference?: string;
  notes?: string;
  allocations: Array<{ supplierPaymentId: string; amount: string }>;
};

/** Remits previously withheld supplier tax and reduces the withholding liability atomically. */
export async function createWithholdingRemittance(tenant: TenantContext, input: CreateWithholdingRemittanceInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const remittanceNumber = input.remittanceNumber.trim().toUpperCase();
  const authority = input.authority.trim();
  const paidAt = parseDateOnly(input.paidAt, "Withholding remittance date");
  if (!remittanceNumber || remittanceNumber.length > 64 || authority.length < 2 || authority.length > 160) {
    throw new Error("A remittance number and tax authority are required and must be within their length limits.");
  }
  if (!Array.isArray(input.allocations) || input.allocations.length < 1 || input.allocations.length > 100 ||
      new Set(input.allocations.map((item) => item.supplierPaymentId)).size !== input.allocations.length) {
    throw new Error("A remittance must allocate to between 1 and 100 distinct withholding payments.");
  }
  const requested = input.allocations.map((item) => ({
    supplierPaymentId: item.supplierPaymentId,
    amount: positiveAmount(item.amount, "Remittance allocation"),
  }));
  const total = requested.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  return withRetry(() => prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } });
    if (!organization) throw new Error("Organization not found.");
    const currency = (input.currency ?? organization.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO currency code.");
    const remittance = await tx.withholdingRemittance.create({
      data: { organizationId: tenant.organizationId, remittanceNumber, authority, amount: total, currency, paidAt, reference: input.reference?.trim() || null, notes: input.notes?.trim() || null },
    });
    for (const item of requested) {
      const payment = await tx.supplierPayment.findFirst({
        where: { id: item.supplierPaymentId, organizationId: tenant.organizationId },
        select: { id: true, currency: true, withholdingAmount: true, paymentNumber: true, paidAt: true },
      });
      if (!payment || payment.withholdingAmount.lte(0)) throw new Error("Every allocation must target a supplier payment with a withholding deduction in this organization.");
      if (payment.currency !== currency) throw new Error("Remittance and withholding payment currencies must match.");
      if (paidAt.getTime() < payment.paidAt.getTime()) throw new Error("A withholding remittance cannot be dated before the supplier payment that created the deduction.");
      const prior = await tx.withholdingRemittanceAllocation.aggregate({
        where: { organizationId: tenant.organizationId, supplierPaymentId: payment.id },
        _sum: { amount: true },
      });
      const outstanding = payment.withholdingAmount.minus(prior._sum.amount ?? new Prisma.Decimal(0));
      if (item.amount.gt(outstanding)) throw new Error("Remittance allocation exceeds the unremitted withholding balance for " + payment.paymentNumber + ".");
      await tx.withholdingRemittanceAllocation.create({
        data: { organizationId: tenant.organizationId, remittanceId: remittance.id, supplierPaymentId: payment.id, amount: item.amount },
      });
    }
    await postOperationalJournal(tx, tenant, {
      journalNumber: ("WHT-" + remittance.id).slice(0, 64),
      sourceType: "WITHHOLDING_REMITTANCE",
      sourceId: remittance.id,
      description: "Withholding tax remittance " + remittance.remittanceNumber + " to " + authority,
      postingDate: paidAt,
      currency,
      lines: [
        { accountCode: "2500", mappingKey: "WITHHOLDING_TAX_PAYABLE", debit: total, description: "Settle withholding tax liability" },
        { accountCode: "1000", mappingKey: "CASH", credit: total, description: "Withholding tax remitted to authority" },
      ],
    });
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.withholding.remittance_created", entityType: "WithholdingRemittance", entityId: remittance.id,
        metadata: { remittanceNumber, authority, amount: total.toString(), currency, allocationCount: requested.length, reference: input.reference?.trim() || null } },
    });
    return tx.withholdingRemittance.findFirstOrThrow({
      where: { id: remittance.id, organizationId: tenant.organizationId },
      include: { allocations: { include: { supplierPayment: { select: { id: true, paymentNumber: true, supplier: { select: { name: true } } } } } } },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}

export type IssueWithholdingCertificateInput = { supplierPaymentId: string; certificateNumber: string };

/** Issues one immutable, tenant-scoped certificate for an existing supplier withholding deduction. */
export async function issueWithholdingCertificate(tenant: TenantContext, input: IssueWithholdingCertificateInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const certificateNumber = input.certificateNumber.trim().toUpperCase();
  if (!certificateNumber || certificateNumber.length > 64) throw new Error("A certificate number of at most 64 characters is required.");
  return withRetry(() => prisma.$transaction(async (tx) => {
    const payment = await tx.supplierPayment.findFirst({
      where: { id: input.supplierPaymentId, organizationId: tenant.organizationId },
      include: { supplier: true, withholdingTaxCode: true },
    });
    if (!payment || payment.withholdingAmount.lte(0) || !payment.withholdingTaxCode || payment.withholdingTaxCode.taxType !== "WITHHOLDING") {
      throw new Error("A certificate can only be issued for a supplier payment with a configured withholding deduction.");
    }
    const organization = await tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { name: true } });
    if (!organization) throw new Error("Organization not found.");
    const certificate = await tx.withholdingCertificate.create({
      data: {
        organizationId: tenant.organizationId,
        supplierPaymentId: payment.id,
        certificateNumber,
        organizationName: organization.name,
        supplierName: payment.supplier.name,
        supplierTaxId: payment.supplier.taxId,
        supplierAddress: payment.supplier.address,
        paymentNumber: payment.paymentNumber,
        paymentDate: payment.paidAt,
        taxCode: payment.withholdingTaxCode.code,
        taxName: payment.withholdingTaxCode.name,
        currency: payment.currency,
        withholdingBase: payment.withholdingBaseAmount,
        withholdingRate: payment.withholdingRate,
        withholdingAmount: payment.withholdingAmount,
      },
    });
    await tx.auditEvent.create({
      data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.withholding.certificate_issued", entityType: "WithholdingCertificate", entityId: certificate.id,
        metadata: { certificateNumber, supplierPaymentId: payment.id, paymentNumber: payment.paymentNumber, supplierId: payment.supplierId, amount: payment.withholdingAmount.toString(), currency: payment.currency } },
    });
    return certificate;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}

export async function getWithholdingCertificate(tenant: TenantContext, certificateId: string) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  if (!certificateId.trim()) return null;
  return prisma.withholdingCertificate.findFirst({
    where: { id: certificateId, organizationId: tenant.organizationId },
  });
}

export async function listWithholdingCertificates(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.withholdingCertificate.findMany({
    where: { organizationId: tenant.organizationId },
    orderBy: [{ issuedAt: "desc" }, { certificateNumber: "asc" }],
    take: 300,
  });
}

export async function listWithholdingRemittances(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.withholdingRemittance.findMany({
    where: { organizationId: tenant.organizationId },
    include: { allocations: { include: { supplierPayment: { select: { paymentNumber: true, supplier: { select: { name: true } } } } } } },
    orderBy: [{ paidAt: "desc" }, { remittanceNumber: "asc" }],
    take: 200,
  });
}

export async function listOutstandingWithholding(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const payments = await prisma.supplierPayment.findMany({
    where: { organizationId: tenant.organizationId, withholdingAmount: { gt: 0 } },
    include: { supplier: { select: { id: true, code: true, name: true } }, withholdingTaxCode: { select: { code: true, name: true } }, withholdingRemittanceAllocations: { select: { amount: true } } },
    orderBy: [{ paidAt: "asc" }, { paymentNumber: "asc" }],
    take: 500,
  });
  return payments.map((payment) => {
    const remitted = payment.withholdingRemittanceAllocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    return { ...payment, remittedAmount: remitted, outstandingAmount: payment.withholdingAmount.minus(remitted) };
  }).filter((payment) => payment.outstandingAmount.gt(0));
}

export async function listSupplierPayments(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.supplierPayment.findMany({ where: { organizationId: tenant.organizationId }, include: { supplier: { select: { id: true, code: true, name: true } }, allocations: true, withholdingCertificate: true }, orderBy: [{ paidAt: "desc" }, { paymentNumber: "asc" }], take: 200 });
}

export async function listSupplierBills(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.supplierBill.findMany({ where: { organizationId: tenant.organizationId }, include: { supplier: { select: { id: true, code: true, name: true } }, lines: true }, orderBy: [{ issueDate: "desc" }, { billNumber: "asc" }], take: 200 });
}

export async function listAccountsPayable(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const bills = await prisma.supplierBill.findMany({ where: { organizationId: tenant.organizationId, status: SupplierBillStatus.ISSUED }, include: { supplier: { select: { id: true, code: true, name: true } }, allocations: { select: { amount: true } } }, orderBy: [{ dueDate: "asc" }, { issueDate: "asc" }], take: 500 });
  return bills.map((bill) => {
    const paid = bill.allocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const outstandingAmount = bill.total.minus(paid);
    return { ...bill, outstandingAmount, isOverdue: outstandingAmount.gt(0) && Boolean(bill.dueDate && bill.dueDate.getTime() < Date.now()) };
  }).filter((bill) => bill.outstandingAmount.gt(0));
}
