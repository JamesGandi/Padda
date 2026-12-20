import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

function parseDate(value: string | null, end = false) {
  if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return null;
  const date = new Date(value + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function csvCell(value: string) {
  const safe = /^[=+@\\-\\t\\r]/.test(value) ? "'" + value : value;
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
  const from = parseDate(params.get("from"));
  const to = parseDate(params.get("to"), true);
  if (!from || !to || from > to) return new Response("Valid from and to dates are required", { status: 400 });

  const payments = await prisma.supplierPayment.findMany({
    where: {
      organizationId: tenant.organizationId,
      paidAt: { gte: from, lte: to },
      withholdingAmount: { gt: 0 },
    },
    include: {
      supplier: { select: { code: true, name: true, taxId: true } },
      withholdingTaxCode: { select: { code: true, name: true, jurisdiction: true } },
      withholdingRemittanceAllocations: { select: { amount: true, remittance: { select: { remittanceNumber: true, paidAt: true, authority: true } } } },
      withholdingCertificate: { select: { certificateNumber: true, issuedAt: true } },
    },
    orderBy: [{ paidAt: "asc" }, { paymentNumber: "asc" }],
  });

  const rows: string[][] = [[
    "Supplier code", "Supplier", "Supplier tax ID", "Payment number", "Payment date", "Currency",
    "Tax jurisdiction", "Tax code", "Tax name", "Withholding base", "Rate (%)", "Withholding deducted",
    "Remitted", "Outstanding", "Certificate number", "Remittance references",
  ]];
  for (const payment of payments) {
    const remitted = payment.withholdingRemittanceAllocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const outstanding = payment.withholdingAmount.minus(remitted);
    rows.push([
      payment.supplier.code ?? "", payment.supplier.name, payment.supplier.taxId ?? "", payment.paymentNumber,
      payment.paidAt.toISOString().slice(0, 10), payment.currency, payment.withholdingTaxCode?.jurisdiction ?? "",
      payment.withholdingTaxCode?.code ?? "", payment.withholdingTaxCode?.name ?? "", payment.withholdingBaseAmount.toFixed(2),
      payment.withholdingRate.toFixed(4), payment.withholdingAmount.toFixed(2), remitted.toFixed(2), outstanding.toFixed(2),
      payment.withholdingCertificate?.certificateNumber ?? "",
      payment.withholdingRemittanceAllocations.map((allocation) => allocation.remittance.remittanceNumber + " (" + allocation.remittance.paidAt.toISOString().slice(0, 10) + ")").join("; "),
    ]);
  }

  const csv = [
    ["Padda supplier withholding schedule", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Period from", from.toISOString().slice(0, 10), "Period to", to.toISOString().slice(0, 10), "", "", "", "", "", "", "", "", "", "", "", ""],
    ...rows,
  ].map((row) => row.map(csvCell).join(",")).join("\\r\\n");

  return new Response("\\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="padda-withholding-schedule.csv"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
