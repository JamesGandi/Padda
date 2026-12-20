import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listCustomerPayments } from "@/modules/finance/accounts-receivable";

function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export async function GET() {
  if (!(await getCurrentSession())) return new Response("Unauthorized", { status: 401 });
  let tenant;
  try {
    tenant = await requireTenantContext();
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) return new Response("Organization context required", { status: 403 });
    throw error;
  }
  if (!hasPermission(tenant, PERMISSIONS.financeRead)) return new Response("Forbidden", { status: 403 });

  const payments = await listCustomerPayments(tenant);
  const rows: string[][] = [[
    "Receipt number", "Customer code", "Customer", "Received date", "Currency",
    "Payment method", "Reference", "Received amount", "Allocated amount",
    "Unapplied amount", "Invoice number", "Allocation amount",
  ]];
  for (const payment of payments) {
    const allocated = payment.allocations.reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const base = [
      payment.paymentNumber,
      payment.customer.code ?? "",
      payment.customer.name,
      payment.receivedAt.toISOString().slice(0, 10),
      payment.currency,
      payment.paymentMethod,
      payment.reference ?? "",
      payment.amount.toFixed(2),
      allocated.toFixed(2),
      payment.amount.minus(allocated).toFixed(2),
    ];
    if (payment.allocations.length === 0) rows.push([...base, "", ""]);
    else payment.allocations.forEach((allocation, index) => {
      const receiptColumns = index === 0 ? base : [...base.slice(0, 7), "", "", ""];
      rows.push([...receiptColumns, allocation.invoice.invoiceNumber, allocation.amount.toFixed(2)]);
    });
  }
  const csv = [
    ["Padda customer receipts", "", "", "", "", "", "", "", "", "", "", ""],
    ["Generated at", new Date().toISOString(), "", "", "", "", "", "", "", "", "", ""],
    ...rows,
  ].map((row) => row.map(csvCell).join(",")).join("\r\n");

  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="padda-customer-receipts.csv"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
