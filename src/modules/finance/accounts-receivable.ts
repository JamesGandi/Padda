import { createHash } from "node:crypto";
import { Prisma, SalesInvoiceStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { postOperationalJournal } from "@/modules/finance/general-ledger";
import { calculateReceivableAging } from "./receivables-aging";

export type RecordCustomerPaymentInput = { customerId: string; paymentNumber: string; amount: string; currency?: string; paymentMethod: string; reference?: string; receivedAt?: string; notes?: string; allocations: Array<{ invoiceId: string; amount: string }> };

function decimalAmount(value: string, label: string) {
  let amount: Prisma.Decimal;
  try { amount = new Prisma.Decimal(value); } catch { throw new Error(label + " must be a valid amount."); }
  if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 4) throw new Error(label + " must be positive with no more than four decimal places.");
  return amount;
}

/** Records a customer receipt and allocates it only to that customers issued invoices. */
export async function recordCustomerPayment(tenant: TenantContext, input: RecordCustomerPaymentInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const paymentNumber = input.paymentNumber.trim().toUpperCase();
  const paymentMethod = input.paymentMethod.trim();
  if (!paymentNumber || paymentNumber.length > 64) throw new Error("Payment number must contain between 1 and 64 characters.");
  if (!paymentMethod || paymentMethod.length > 40) throw new Error("Payment method must contain between 1 and 40 characters.");
  if (!Array.isArray(input.allocations) || input.allocations.length > 100) throw new Error("A payment can contain at most 100 invoice allocations.");
  const amount = decimalAmount(input.amount, "Payment amount");
  const allocations = input.allocations.map((item) => ({ invoiceId: item.invoiceId.trim(), amount: decimalAmount(item.amount, "Allocation amount") }));
  if (new Set(allocations.map((item) => item.invoiceId)).size !== allocations.length) throw new Error("An invoice can appear only once in a payment allocation.");
  const allocationTotal = allocations.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  if (allocationTotal.gt(amount)) throw new Error("Allocated amount cannot exceed the received payment.");
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
  if (!Number.isFinite(receivedAt.getTime())) throw new Error("Payment date is invalid.");
  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, organizationId: tenant.organizationId, isActive: true } });
      if (!customer) throw new Error("Active customer not found in this organization.");
      const organization = await tx.organization.findUnique({
        where: { id: tenant.organizationId },
        select: { currency: true, customerAllocationEventsCutoverAt: true },
      });
      if (!organization) throw new Error("Organization not found.");
      if (allocations.length > 0 && organization.customerAllocationEventsCutoverAt &&
          receivedAt.toISOString().slice(0, 10) < organization.customerAllocationEventsCutoverAt.toISOString().slice(0, 10)) {
        throw new Error("Customer receipt allocations cannot be backdated before the immutable allocation-history cutover date.");
      }
      const currency = (input.currency ?? organization.currency).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO currency code.");
      const payment = await tx.customerPayment.create({ data: { organizationId: tenant.organizationId, customerId: customer.id, paymentNumber, amount, currency, paymentMethod, reference: input.reference?.trim() || null, receivedAt, notes: input.notes?.trim() || null } });
      for (const allocation of allocations) {
        const invoice = await tx.salesInvoice.findFirst({ where: { id: allocation.invoiceId, organizationId: tenant.organizationId, customerId: customer.id } });
        if (!invoice) throw new Error("Invoice not found for this customer and organization.");
        const payableStatuses = new Set<SalesInvoiceStatus>([SalesInvoiceStatus.ISSUED, SalesInvoiceStatus.PARTIALLY_PAID]);
        if (!payableStatuses.has(invoice.status)) throw new Error("Only issued or partially paid invoices can receive payments.");
        if (invoice.issuedAt && receivedAt.toISOString().slice(0, 10) < invoice.issuedAt.toISOString().slice(0, 10)) {
          throw new Error("Customer payment date cannot be before the invoice issue date.");
        }
        if (invoice.currency !== currency) throw new Error("Payment and invoice currencies must match.");
        const prior = await tx.customerPaymentAllocation.aggregate({ where: { organizationId: tenant.organizationId, invoiceId: invoice.id }, _sum: { amount: true } });
        const outstanding = invoice.total.minus(prior._sum.amount ?? new Prisma.Decimal(0));
        if (allocation.amount.gt(outstanding)) throw new Error("Allocation exceeds the invoice outstanding balance.");
        const allocationRow = await tx.customerPaymentAllocation.create({ data: { organizationId: tenant.organizationId, paymentId: payment.id, invoiceId: invoice.id, amount: allocation.amount } });
        await tx.customerPaymentAllocationEvent.create({ data: { organizationId: tenant.organizationId, allocationId: allocationRow.id, amount: allocation.amount, effectiveAt: receivedAt, actorUserId: tenant.userId, sourceType: "CUSTOMER_PAYMENT", sourceId: payment.id } });
        const paid = (prior._sum.amount ?? new Prisma.Decimal(0)).plus(allocation.amount);
        await tx.salesInvoice.update({ where: { id: invoice.id }, data: { status: paid.gte(invoice.total) ? SalesInvoiceStatus.PAID : SalesInvoiceStatus.PARTIALLY_PAID } });
      }
      const unapplied = amount.minus(allocationTotal);
      const journalLines: Array<{ accountCode: string; mappingKey?: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal; description?: string }> = [
        { accountCode: "1000", mappingKey: "CASH", debit: amount, description: "Customer receipt" },
      ];
      if (allocationTotal.gt(0)) journalLines.push({ accountCode: "1100", mappingKey: "ACCOUNTS_RECEIVABLE", credit: allocationTotal, description: "Receivables settled" });
      if (unapplied.gt(0)) journalLines.push({ accountCode: "2300", mappingKey: "CUSTOMER_ADVANCES", credit: unapplied, description: "Unapplied customer receipt" });
      await postOperationalJournal(tx, tenant, {
        journalNumber: ("CP-" + payment.id).slice(0, 64),
        sourceType: "CUSTOMER_PAYMENT",
        sourceId: payment.id,
        description: "Customer receipt " + payment.paymentNumber,
        postingDate: receivedAt,
        currency,
        lines: journalLines,
      });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.customer_payment.recorded", entityType: "CustomerPayment", entityId: payment.id, metadata: { paymentNumber, customerId: customer.id, amount: amount.toString(), currency, allocated: allocationTotal.toString(), unapplied: amount.minus(allocationTotal).toString(), allocationCount: allocations.length } } });
      return tx.customerPayment.findFirstOrThrow({ where: { id: payment.id, organizationId: tenant.organizationId }, include: { customer: { select: { id: true, code: true, name: true } }, allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, total: true, status: true } } } } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Payment number is already in use.");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new Error("Payment allocation conflicted with another update. Please retry.");
    throw error;
  }
}

/** Applies a previously received customer advance to issued invoices without recording cash again. */
export async function allocateCustomerPayment(
  tenant: TenantContext,
  input: { paymentId: string; applicationId: string; allocations: Array<{ invoiceId: string; amount: string }> },
) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(input.applicationId)) throw new Error("Application reference is invalid.");
  if (!Array.isArray(input.allocations) || input.allocations.length < 1 || input.allocations.length > 100) {
    throw new Error("Choose between 1 and 100 invoice allocations.");
  }
  const allocations = input.allocations.map((item) => ({
    invoiceId: item.invoiceId.trim(),
    amount: decimalAmount(item.amount, "Allocation amount"),
  }));
  if (new Set(allocations.map((item) => item.invoiceId)).size !== allocations.length) {
    throw new Error("An invoice can appear only once in an allocation.");
  }
  const applicationId = input.applicationId;
  const sourceId = input.paymentId + ":" + applicationId;
  const appliedAt = new Date();
  try {
    return await prisma.$transaction(async (tx) => {
      const existingJournal = await tx.journalEntry.findFirst({
        where: { organizationId: tenant.organizationId, sourceType: "CUSTOMER_PAYMENT_ALLOCATION", sourceId },
        select: { id: true, status: true },
      });
      if (existingJournal) {
        if (existingJournal.status !== "POSTED") throw new Error("This receipt application is already being processed. Refresh and retry.");
        return tx.customerPayment.findFirstOrThrow({
          where: { id: input.paymentId, organizationId: tenant.organizationId },
          include: {
            customer: { select: { id: true, code: true, name: true } },
            allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, total: true, status: true } } } },
          },
        });
      }
      const organization = await tx.organization.findUnique({
        where: { id: tenant.organizationId },
        select: { customerAllocationEventsCutoverAt: true },
      });
      if (!organization) throw new Error("Organization not found.");
      if (organization.customerAllocationEventsCutoverAt &&
          appliedAt.toISOString().slice(0, 10) < organization.customerAllocationEventsCutoverAt.toISOString().slice(0, 10)) {
        throw new Error("Receipt applications cannot be posted before the immutable allocation-history cutover date.");
      }
      const payment = await tx.customerPayment.findFirst({
        where: { id: input.paymentId, organizationId: tenant.organizationId },
        include: { allocations: { select: { amount: true } } },
      });
      if (!payment) throw new Error("Customer receipt not found in this organization.");
      if (appliedAt.toISOString().slice(0, 10) < payment.receivedAt.toISOString().slice(0, 10)) {
        throw new Error("Receipt application date cannot be before the customer receipt date.");
      }
      const alreadyAllocated = payment.allocations.reduce(
        (sum, item) => sum.plus(item.amount),
        new Prisma.Decimal(0),
      );
      const unapplied = payment.amount.minus(alreadyAllocated);
      const requested = allocations.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
      if (requested.gt(unapplied)) throw new Error("Allocation exceeds the unapplied receipt balance.");
      for (const allocation of allocations) {
        const invoice = await tx.salesInvoice.findFirst({
          where: {
            id: allocation.invoiceId,
            organizationId: tenant.organizationId,
            customerId: payment.customerId,
          },
        });
        if (!invoice) throw new Error("Invoice not found for this customer and organization.");
        if (invoice.status !== SalesInvoiceStatus.ISSUED && invoice.status !== SalesInvoiceStatus.PARTIALLY_PAID) {
          throw new Error("Only issued or partially paid invoices can receive allocations.");
        }
        if (invoice.issuedAt && appliedAt.toISOString().slice(0, 10) < invoice.issuedAt.toISOString().slice(0, 10)) {
          throw new Error("Receipt application date cannot be before the invoice issue date.");
        }
        if (invoice.currency !== payment.currency) throw new Error("Receipt and invoice currencies must match.");
        const prior = await tx.customerPaymentAllocation.aggregate({
          where: { organizationId: tenant.organizationId, invoiceId: invoice.id },
          _sum: { amount: true },
        });
        const paid = (prior._sum.amount ?? new Prisma.Decimal(0)).plus(allocation.amount);
        if (paid.gt(invoice.total)) throw new Error("Allocation exceeds the invoice outstanding balance.");
        const existingAllocation = await tx.customerPaymentAllocation.findFirst({
          where: { organizationId: tenant.organizationId, paymentId: payment.id, invoiceId: invoice.id },
          select: { id: true, amount: true },
        });
        if (existingAllocation) {
          await tx.customerPaymentAllocation.update({
            where: { id: existingAllocation.id },
            data: { amount: existingAllocation.amount.plus(allocation.amount) },
          });
          await tx.customerPaymentAllocationEvent.create({ data: { organizationId: tenant.organizationId, allocationId: existingAllocation.id, amount: allocation.amount, effectiveAt: appliedAt, actorUserId: tenant.userId, sourceType: "CUSTOMER_PAYMENT_ALLOCATION", sourceId } });
        } else {
          const allocationRow = await tx.customerPaymentAllocation.create({
            data: {
              organizationId: tenant.organizationId,
              paymentId: payment.id,
              invoiceId: invoice.id,
              amount: allocation.amount,
            },
          });
          await tx.customerPaymentAllocationEvent.create({ data: { organizationId: tenant.organizationId, allocationId: allocationRow.id, amount: allocation.amount, effectiveAt: appliedAt, actorUserId: tenant.userId, sourceType: "CUSTOMER_PAYMENT_ALLOCATION", sourceId } });
        }
        await tx.salesInvoice.update({
          where: { id: invoice.id },
          data: { status: paid.gte(invoice.total) ? SalesInvoiceStatus.PAID : SalesInvoiceStatus.PARTIALLY_PAID },
        });
      }
      await postOperationalJournal(tx, tenant, {
        journalNumber: "CPA-" + createHash("sha256").update(sourceId).digest("hex").slice(0, 32),
        sourceType: "CUSTOMER_PAYMENT_ALLOCATION",
        sourceId,
        description: "Apply customer receipt " + payment.paymentNumber,
        postingDate: appliedAt,
        currency: payment.currency,
        lines: [
          { accountCode: "2300", mappingKey: "CUSTOMER_ADVANCES", debit: requested, description: "Apply customer advance" },
          { accountCode: "1100", mappingKey: "ACCOUNTS_RECEIVABLE", credit: requested, description: "Settle customer receivable" },
        ],
      });
      await tx.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId,
          action: "finance.customer_payment.allocated",
          entityType: "CustomerPayment",
          entityId: payment.id,
          metadata: {
            applicationId,
            amount: requested.toString(),
            currency: payment.currency,
            allocationCount: allocations.length,
            invoiceIds: allocations.map((item) => item.invoiceId),
          },
        },
      });
      return tx.customerPayment.findFirstOrThrow({
        where: { id: payment.id, organizationId: tenant.organizationId },
        include: {
          customer: { select: { id: true, code: true, name: true } },
          allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, total: true, status: true } } } },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new Error("Receipt allocation conflicted with another update. Please retry.");
    }
    throw error;
  }
}

export async function listCustomerPayments(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.customerPayment.findMany({ where: { organizationId: tenant.organizationId }, include: { customer: { select: { id: true, code: true, name: true } }, allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, total: true, status: true } } } } }, orderBy: [{ receivedAt: "desc" }, { paymentNumber: "asc" }] });
}

export async function listAccountsReceivable(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const invoices = await prisma.salesInvoice.findMany({ where: { organizationId: tenant.organizationId, status: { in: [SalesInvoiceStatus.ISSUED, SalesInvoiceStatus.PARTIALLY_PAID, SalesInvoiceStatus.PAID] } }, include: { customer: { select: { id: true, code: true, name: true } }, allocations: true }, orderBy: [{ dueDate: "asc" }, { issueDate: "asc" }] });
  const asOf = new Date();
  return invoices.map((invoice) => {
    const paid = invoice.allocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const outstandingAmount = invoice.total.minus(paid);
    const aging = calculateReceivableAging({ outstandingAmount, dueDate: invoice.dueDate, asOf });
    return { ...invoice, paidAmount: paid, outstandingAmount, ...aging, isOverdue: aging.daysPastDue > 0 };
  });
}