import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listAccountsReceivable } from "@/modules/finance/accounts-receivable";

function csvCell(value: string) {
  const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export async function GET() {
  if (!(await getCurrentSession())) return new Response("Unauthorized", { status: 401 });
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) {
    if (error instanceof UnauthorizedTenantContextError) return new Response("Organization context required", { status: 403 });
    throw error;
  }
  if (!hasPermission(tenant, PERMISSIONS.financeRead)) return new Response("Forbidden", { status: 403 });

  const invoices = await listAccountsReceivable(tenant);
  const rows: string[][] = [[
    "Invoice", "Customer code", "Customer", "Issue date", "Due date", "Currency",
    "Invoice total", "Paid", "Outstanding", "Days overdue", "Aging bucket", "Status",
  ]];
  for (const invoice of invoices) {
    rows.push([
      invoice.invoiceNumber,
      invoice.customer.code ?? "",
      invoice.customer.name,
      invoice.issueDate?.toISOString().slice(0, 10) ?? "",
      invoice.dueDate?.toISOString().slice(0, 10) ?? "",
      invoice.currency,
      invoice.total.toFixed(2),
      invoice.paidAmount.toFixed(2),
      invoice.outstandingAmount.toFixed(2),
      String(invoice.daysPastDue),
      invoice.bucket,
      invoice.status,
    ]);
  }
  const csv = [
    ["Padda accounts receivable aging", "", "", "", "", "", "", "", "", "", "", ""],
    ["Generated at", new Date().toISOString(), "", "", "", "", "", "", "", "", "", ""],
    ...rows,
  ].map((row) => row.map(csvCell).join(",")).join("\r\n");

  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="padda-receivables-aging.csv"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
