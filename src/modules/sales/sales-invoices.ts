import { Prisma, SalesInvoiceStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { postOperationalJournal } from "@/modules/finance/general-ledger";
import { calculateTax } from "@/modules/finance/tax-calculations";

async function withSerializableRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034" || attempt >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

export type CreateSalesInvoiceInput = {
  salesOrderId: string;
  invoiceNumber: string;
  dueDate?: string;
  lines: Array<{ dispatchLineId: string; quantity: string; taxRate?: string; taxCodeId?: string }>;
};

function money(value: Prisma.Decimal) { return value.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP); }

/** Creates a draft invoice from dispatched quantities; only issued invoices consume billable quantity. */
export async function createSalesInvoiceDraft(tenant: TenantContext, input: CreateSalesInvoiceInput) {
  assertPermission(tenant, PERMISSIONS.invoicesManage);
  const invoiceNumber = input.invoiceNumber.trim().toUpperCase();
  if (!invoiceNumber || invoiceNumber.length > 64) throw new Error("Invoice number must contain between 1 and 64 characters.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("An invoice must contain between 1 and 100 lines.");
  const requested = input.lines.map((line) => {
    const quantity = new Prisma.Decimal(line.quantity);
    const taxRate = new Prisma.Decimal(line.taxRate ?? "0");
    if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > 4) throw new Error("Invoice quantity must be positive and have no more than four decimal places.");
    if (!taxRate.isFinite() || taxRate.lt(0) || taxRate.gt(100) || taxRate.decimalPlaces() > 4) throw new Error("Tax rate must be between 0 and 100 percent, with no more than four decimal places.");
    if (line.taxCodeId && line.taxRate !== undefined) throw new Error("Choose a configured tax code or a manual legacy tax rate, not both.");
    return { dispatchLineId: line.dispatchLineId.trim(), quantity, taxRate, taxCodeId: line.taxCodeId?.trim() || null };
  });
  if (new Set(requested.map((line) => line.dispatchLineId)).size !== requested.length) throw new Error("A dispatched line can appear only once on an invoice.");
  if (input.dueDate) { const parsedDueDate = new Date(input.dueDate + "T00:00:00.000Z"); if (!Number.isFinite(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== input.dueDate) throw new Error("Due date must use a valid YYYY-MM-DD date."); }

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({ where: { id: input.salesOrderId, organizationId: tenant.organizationId }, include: { customer: true } });
      if (!order) throw new Error("Sales order not found in this organization.");
      const organization = await tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } });
      if (!organization) throw new Error("Organization not found.");
      const lines = [];
      const invoiceDate = new Date();
      for (const item of requested) {
        const dispatchLine = await tx.salesOrderDispatchLine.findFirst({
          where: { id: item.dispatchLineId, organizationId: tenant.organizationId, dispatch: { salesOrderId: order.id } },
          include: { salesOrderLine: true },
        });
        if (!dispatchLine) throw new Error("Dispatched line not found for this sales order.");
        const billed = await tx.salesInvoiceLine.aggregate({
          where: { organizationId: tenant.organizationId, dispatchLineId: dispatchLine.id, invoice: { status: { in: [SalesInvoiceStatus.ISSUED, SalesInvoiceStatus.PARTIALLY_PAID, SalesInvoiceStatus.PAID] } } },
          _sum: { quantity: true },
        });
        const remaining = dispatchLine.quantity.minus(billed._sum.quantity ?? new Prisma.Decimal(0));
        if (item.quantity.gt(remaining)) throw new Error("Invoice quantity exceeds dispatched quantity not yet invoiced.");
        const subtotal = money(item.quantity.mul(dispatchLine.salesOrderLine.unitPrice));
        let appliedRate = item.taxRate;
        if (item.taxCodeId) {
          const taxCode = await tx.taxCode.findFirst({ where: { id: item.taxCodeId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } });
          if (!taxCode) throw new Error("Configured tax code not found or inactive.");
          const rates = await tx.taxRate.findMany({ where: { organizationId: tenant.organizationId, taxCodeId: taxCode.id, effectiveFrom: { lte: invoiceDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: invoiceDate } }] }, orderBy: { effectiveFrom: "desc" }, take: 2 });
          if (rates.length !== 1) throw new Error(rates.length ? "Tax code has overlapping effective rates." : "No configured tax rate is effective today.");
          appliedRate = rates[0].rate;
        }
        const calculated = calculateTax({ amount: subtotal.toString(), rate: appliedRate.toString() });
        lines.push({ organizationId: tenant.organizationId, salesOrderLineId: dispatchLine.salesOrderLineId, dispatchLineId: dispatchLine.id, description: dispatchLine.salesOrderLine.description, quantity: item.quantity, unitPrice: dispatchLine.salesOrderLine.unitPrice, subtotal, taxRate: appliedRate, taxCodeId: item.taxCodeId, taxAmount: calculated.tax, total: subtotal.plus(calculated.tax) });
      }
      const subtotal = lines.reduce((sum, line) => sum.plus(line.subtotal), new Prisma.Decimal(0));
      const taxTotal = lines.reduce((sum, line) => sum.plus(line.taxAmount), new Prisma.Decimal(0));
      const invoice = await tx.salesInvoice.create({
        data: { organizationId: tenant.organizationId, customerId: order.customerId, salesOrderId: order.id, invoiceNumber, currency: organization.currency, dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : null, subtotal: money(subtotal), taxTotal: money(taxTotal), total: money(subtotal.plus(taxTotal)) },
      });
      await tx.salesInvoiceLine.createMany({ data: lines.map((line) => ({ ...line, invoiceId: invoice.id })) });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.invoice.draft_created", entityType: "SalesInvoice", entityId: invoice.id, metadata: { invoiceNumber, salesOrderId: order.id, lineCount: lines.length, subtotal: invoice.subtotal.toString(), taxTotal: invoice.taxTotal.toString(), total: invoice.total.toString(), currency: invoice.currency } } });
      return tx.salesInvoice.findFirstOrThrow({ where: { id: invoice.id, organizationId: tenant.organizationId }, include: { customer: true, lines: true } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Invoice number is already in use.");
    throw error;
  }
}

/** Issues a draft only after rechecking that dispatched quantities remain unbilled. */
export async function issueSalesInvoice(tenant: TenantContext, invoiceId: string) {
  assertPermission(tenant, PERMISSIONS.invoicesManage);
  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const invoice = await tx.salesInvoice.findFirst({ where: { id: invoiceId, organizationId: tenant.organizationId }, include: { lines: true } });
    if (!invoice) throw new Error("Invoice not found in this organization.");
    if (invoice.status !== SalesInvoiceStatus.DRAFT) throw new Error("Only draft invoices can be issued.");
    for (const line of invoice.lines) {
      const dispatchLine = await tx.salesOrderDispatchLine.findFirst({ where: { id: line.dispatchLineId, organizationId: tenant.organizationId } });
      if (!dispatchLine) throw new Error("The source dispatch line no longer exists.");
      const billed = await tx.salesInvoiceLine.aggregate({
        where: { organizationId: tenant.organizationId, dispatchLineId: line.dispatchLineId, invoiceId: { not: invoice.id }, invoice: { status: { in: [SalesInvoiceStatus.ISSUED, SalesInvoiceStatus.PARTIALLY_PAID, SalesInvoiceStatus.PAID] } } },
        _sum: { quantity: true },
      });
      if (line.quantity.gt(dispatchLine.quantity.minus(billed._sum.quantity ?? new Prisma.Decimal(0)))) throw new Error("Invoice quantity exceeds dispatched quantity not yet invoiced.");
    }
    const now = new Date();
    const issuedLines = [];
    for (const line of invoice.lines) {
      if (!line.taxCodeId) { issuedLines.push(line); continue; }
      const rates = await tx.taxRate.findMany({
        where: { organizationId: tenant.organizationId, taxCodeId: line.taxCodeId, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
        orderBy: { effectiveFrom: "desc" }, take: 2,
      });
      if (rates.length !== 1) throw new Error(rates.length ? "Configured tax code has overlapping effective rates on invoice issue date." : "Configured tax code has no effective rate on invoice issue date.");
      const calculated = calculateTax({ amount: line.subtotal.toString(), rate: rates[0].rate.toString() });
      issuedLines.push(await tx.salesInvoiceLine.update({
        where: { id: line.id },
        data: { taxRate: rates[0].rate, taxAmount: calculated.tax, total: line.subtotal.plus(calculated.tax) },
      }));
    }
    const revenue = issuedLines.reduce((sum, line) => sum.plus(line.subtotal), new Prisma.Decimal(0));
    const tax = issuedLines.reduce((sum, line) => sum.plus(line.taxAmount), new Prisma.Decimal(0));
    const invoiceTotal = money(revenue.plus(tax));
    await tx.salesInvoice.update({ where: { id: invoice.id }, data: { subtotal: money(revenue), taxTotal: money(tax), total: invoiceTotal } });
    const journalLines: Array<{ accountCode: string; mappingKey?: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal; description?: string }> = [
      { accountCode: "1100", mappingKey: "ACCOUNTS_RECEIVABLE", debit: invoiceTotal, description: "Customer receivable" },
      { accountCode: "4000", mappingKey: "SALES_REVENUE", credit: revenue, description: "Sales revenue" },
    ];
    if (tax.gt(0)) journalLines.push({ accountCode: "2100", mappingKey: "OUTPUT_TAX_PAYABLE", credit: tax, description: "Output tax payable" });
    await postOperationalJournal(tx, tenant, {
      journalNumber: ("SI-" + invoice.id).slice(0, 64),
      sourceType: "SALES_INVOICE",
      sourceId: invoice.id,
      description: "Invoice " + invoice.invoiceNumber + " issued",
      postingDate: now,
      currency: invoice.currency,
      lines: journalLines,
    });
    const issued = await tx.salesInvoice.updateMany({ where: { id: invoice.id, organizationId: tenant.organizationId, status: SalesInvoiceStatus.DRAFT }, data: { status: SalesInvoiceStatus.ISSUED, issueDate: now, issuedAt: now } });
    if (issued.count !== 1) throw new Error("Invoice was changed by another request. Refresh and retry.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.invoice.issued", entityType: "SalesInvoice", entityId: invoice.id, metadata: { invoiceNumber: invoice.invoiceNumber, customerId: invoice.customerId, total: invoiceTotal.toString(), currency: invoice.currency } } });
    return tx.salesInvoice.findFirstOrThrow({ where: { id: invoice.id, organizationId: tenant.organizationId }, include: { customer: true, lines: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

export async function listSalesInvoices(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.invoicesRead);
  return prisma.salesInvoice.findMany({ where: { organizationId: tenant.organizationId }, include: { customer: { select: { id: true, code: true, name: true } }, lines: true }, orderBy: [{ createdAt: "desc" }, { invoiceNumber: "asc" }], take: 100 });
}