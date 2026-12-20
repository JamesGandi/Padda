import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

function parseDate(value: string | null, end = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function csvCell(value: string) {
  const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export async function GET(request: Request) {
  if (!(await getCurrentSession())) return new Response("Unauthorized", { status: 401 });
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) {
    if (error instanceof UnauthorizedTenantContextError) return new Response("Organization context required", { status: 403 });
    throw error;
  }
  if (!hasPermission(tenant, PERMISSIONS.financeRead)) return new Response("Forbidden", { status: 403 });

  const params = new URL(request.url).searchParams;
  const supplierId = params.get("supplierId")?.trim() ?? "";
  if (!supplierId) return new Response("Supplier is required", { status: 400 });
  const from = parseDate(params.get("from"));
  const to = parseDate(params.get("to"), true);
  if (!from || !to || from > to) return new Response("Valid from and to dates are required", { status: 400 });

  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, organizationId: tenant.organizationId },
    select: { code: true, name: true, taxId: true, address: true },
  });
  if (!supplier) return new Response("Supplier not found", { status: 404 });

  const payments = await prisma.supplierPayment.findMany({
    where: { organizationId: tenant.organizationId, supplierId, paidAt: { gte: from, lte: to }, withholdingAmount: { gt: 0 } },
    include: {
      withholdingTaxCode: { select: { code: true, name: true, jurisdiction: true } },
      withholdingRemittanceAllocations: { include: { remittance: { select: { remittanceNumber: true, authority: true, paidAt: true, reference: true } } } },
      withholdingCertificate: { select: { certificateNumber: true, issuedAt: true } },
    },
    orderBy: [{ paidAt: "asc" }, { paymentNumber: "asc" }],
  });

  const rows: string[][] = [
    ["Padda supplier withholding statement", "", "", "", "", "", "", "", "", "", "", ""],
    ["Supplier code", supplier.code, "Supplier", supplier.name, "Tax ID", supplier.taxId ?? "", "", "", "", "", "", ""],
    ["Address", supplier.address ?? "", "Period from", from.toISOString().slice(0, 10), "Period to", to.toISOString().slice(0, 10), "", "", "", "", "", ""],
    ["Payment number", "Payment date", "Currency", "Tax jurisdiction", "Tax code", "Tax name", "Withholding base", "Rate (%)", "Deducted", "Remitted", "Outstanding", "Certificate"],
  ];
  const totals = new Map<string, { base: Prisma.Decimal; deducted: Prisma.Decimal; remitted: Prisma.Decimal; outstanding: Prisma.Decimal }>();
  for (const payment of payments) {
    const remitted = payment.withholdingRemittanceAllocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const outstanding = payment.withholdingAmount.minus(remitted);
    const total = totals.get(payment.currency) ?? { base: new Prisma.Decimal(0), deducted: new Prisma.Decimal(0), remitted: new Prisma.Decimal(0), outstanding: new Prisma.Decimal(0) };
    total.base = total.base.plus(payment.withholdingBaseAmount);
    total.deducted = total.deducted.plus(payment.withholdingAmount);
    total.remitted = total.remitted.plus(remitted);
    total.outstanding = total.outstanding.plus(outstanding);
    totals.set(payment.currency, total);
    rows.push([
      payment.paymentNumber, payment.paidAt.toISOString().slice(0, 10), payment.currency,
      payment.withholdingTaxCode?.jurisdiction ?? "", payment.withholdingTaxCode?.code ?? "",
      payment.withholdingTaxCode?.name ?? "", payment.withholdingBaseAmount.toFixed(2),
      payment.withholdingRate.toFixed(4), payment.withholdingAmount.toFixed(2), remitted.toFixed(2),
      outstanding.toFixed(2), payment.withholdingCertificate?.certificateNumber ?? "",
    ]);
    for (const allocation of payment.withholdingRemittanceAllocations) {
      rows.push(["", "Remittance " + allocation.remittance.remittanceNumber, allocation.remittance.paidAt.toISOString().slice(0, 10), allocation.remittance.authority, allocation.remittance.reference ?? "", allocation.amount.toFixed(2), "", "", "", "", "", ""]);
    }
  }
  rows.push(["", "", "", "", "", "", "", "", "", "", "", ""]);
  rows.push(["Currency", "Total base", "Total deducted", "Total remitted", "Outstanding", "", "", "", "", "", "", ""]);
  for (const [currency, total] of totals) {
    rows.push([currency, total.base.toFixed(2), total.deducted.toFixed(2), total.remitted.toFixed(2), total.outstanding.toFixed(2), "", "", "", "", "", "", ""]);
  }

  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="padda-supplier-withholding-statement.csv"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
