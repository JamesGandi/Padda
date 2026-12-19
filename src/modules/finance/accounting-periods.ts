import { AccountingPeriodStatus, JournalEntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

function dateOnly(value: string, label: string, end = false) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) throw new Error(label + " must be a valid YYYY-MM-DD date.");
  const date = new Date(value + (end ? "T23:59:59.999Z" : "T00:00:00.000Z"));
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(label + " is not a real calendar date.");
  return date;
}

export async function listAccountingPeriods(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.ledgerRead);
  return prisma.accountingPeriod.findMany({ where: { organizationId: tenant.organizationId }, orderBy: [{ startDate: "desc" }] });
}

export async function createAccountingPeriod(tenant: TenantContext, input: { name: string; startDate: string; endDate: string }) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new Error("Period name must be between 2 and 80 characters.");
  const startDate = dateOnly(input.startDate, "Start date");
  const endDate = dateOnly(input.endDate, "End date", true);
  if (startDate > endDate) throw new Error("Accounting period start must be on or before its end.");
  try {
    return await prisma.$transaction(async (tx) => {
      const overlap = await tx.accountingPeriod.findFirst({ where: { organizationId: tenant.organizationId, startDate: { lte: endDate }, endDate: { gte: startDate } }, select: { id: true } });
      if (overlap) throw new Error("Accounting periods cannot overlap.");
      const period = await tx.accountingPeriod.create({ data: { organizationId: tenant.organizationId, name, startDate, endDate } });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.created", entityType: "AccountingPeriod", entityId: period.id, metadata: { name, startDate: startDate.toISOString(), endDate: endDate.toISOString() } } });
      return period;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) throw new Error("The period overlaps or conflicts with another period. Refresh and retry.");
    throw error;
  }
}

export async function closeAccountingPeriod(tenant: TenantContext, periodId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, organizationId: tenant.organizationId } });
    if (!period) throw new Error("Accounting period not found.");
    if (period.status === AccountingPeriodStatus.CLOSED) throw new Error("Accounting period is already closed.");
    const drafts = await tx.journalEntry.count({ where: { organizationId: tenant.organizationId, status: JournalEntryStatus.DRAFT, postingDate: { gte: period.startDate, lte: period.endDate } } });
    if (drafts) throw new Error("Resolve all draft journals in this period before closing it.");
    const result = await tx.accountingPeriod.updateMany({ where: { id: period.id, organizationId: tenant.organizationId, status: AccountingPeriodStatus.OPEN }, data: { status: AccountingPeriodStatus.CLOSED, closedAt: new Date(), closedByUserId: tenant.userId } });
    if (result.count !== 1) throw new Error("Accounting period changed during closing. Refresh and retry.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.closed", entityType: "AccountingPeriod", entityId: period.id, metadata: { name: period.name } } });
    return tx.accountingPeriod.findFirstOrThrow({ where: { id: period.id, organizationId: tenant.organizationId } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reopenAccountingPeriod(tenant: TenantContext, periodId: string) {
  assertPermission(tenant, PERMISSIONS.ledgerManage);
  return prisma.$transaction(async (tx) => {
    const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, organizationId: tenant.organizationId } });
    if (!period) throw new Error("Accounting period not found.");
    if (period.status !== AccountingPeriodStatus.CLOSED) throw new Error("Only a closed accounting period can be reopened.");
    const result = await tx.accountingPeriod.updateMany({ where: { id: period.id, organizationId: tenant.organizationId, status: AccountingPeriodStatus.CLOSED }, data: { status: AccountingPeriodStatus.OPEN, closedAt: null, closedByUserId: null } });
    if (result.count !== 1) throw new Error("Accounting period changed during reopening. Refresh and retry.");
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.accounting_period.reopened", entityType: "AccountingPeriod", entityId: period.id, metadata: { name: period.name } } });
    return tx.accountingPeriod.findFirstOrThrow({ where: { id: period.id, organizationId: tenant.organizationId } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Legacy organizations without configured periods remain operable during rollout. Once configured, every posting date must belong to an open period. */
export async function assertPostingDateInOpenPeriod(tx: Prisma.TransactionClient, organizationId: string, postingDate: Date) {
  const configured = await tx.accountingPeriod.count({ where: { organizationId } });
  if (!configured) return;
  const period = await tx.accountingPeriod.findFirst({ where: { organizationId, startDate: { lte: postingDate }, endDate: { gte: postingDate } }, select: { status: true } });
  if (!period) throw new Error("Posting date is outside every configured accounting period.");
  if (period.status !== AccountingPeriodStatus.OPEN) throw new Error("Posting date belongs to a closed accounting period.");
}
