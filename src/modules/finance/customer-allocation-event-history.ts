import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

async function withSerializableRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034" || attempt >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

export async function getCustomerAllocationEventHistoryStatus(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  const organization = await prisma.organization.findUnique({
    where: { id: tenant.organizationId },
    select: {
      customerAllocationEventsCutoverAt: true,
      customerAllocationEventsBaselineEventCount: true,
    },
  });
  if (!organization) throw new Error("Organization not found.");
  return organization;
}

/**
 * Establishes the earliest trustworthy AR allocation-history date for an
 * organization. Legacy cumulative rows receive one opening event at cutover;
 * rows that already have event history must reconcile exactly or the entire
 * cutover is aborted.
 */
export async function initializeCustomerAllocationEventHistory(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const cutoverAt = new Date();
  const sourceId = "AR-ALLOCATION-CUTOVER-" + cutoverAt.getTime();

  return withSerializableRetry(() => prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { customerAllocationEventsCutoverAt: true },
    });
    if (!organization) throw new Error("Organization not found.");
    if (organization.customerAllocationEventsCutoverAt) {
      throw new Error("Customer allocation event history has already been initialized for this organization.");
    }

    const allocations = await tx.customerPaymentAllocation.findMany({
      where: { organizationId: tenant.organizationId },
      select: { id: true, amount: true, payment: { select: { currency: true, receivedAt: true } }, invoice: { select: { issuedAt: true } }, events: { select: { amount: true, effectiveAt: true } } },
      orderBy: { id: "asc" },
    });
    const baselineEvents: Array<{
      organizationId: string;
      allocationId: string;
      amount: Prisma.Decimal;
      effectiveAt: Date;
      actorUserId: string;
      sourceType: string;
      sourceId: string;
    }> = [];
    const baselineAmountsByCurrency = new Map<string, Prisma.Decimal>();

    for (const allocation of allocations) {
      const eventTotal = allocation.events.reduce((sum, event) => sum.plus(event.amount), new Prisma.Decimal(0));
      const earliestValidDate = allocation.invoice.issuedAt && allocation.invoice.issuedAt > allocation.payment.receivedAt
        ? allocation.invoice.issuedAt
        : allocation.payment.receivedAt;
      if (allocation.events.some((event) => event.effectiveAt.toISOString().slice(0, 10) < earliestValidDate.toISOString().slice(0, 10))) {
        throw new Error("Allocation history contains an event dated before its invoice issue or receipt date for record " + allocation.id + ". No cutover was performed.");
      }
      if (allocation.events.length > 0) {
        if (!eventTotal.equals(allocation.amount)) {
          throw new Error("Allocation history does not match the current allocation balance for record " + allocation.id + ". No cutover was performed; investigate the event history before retrying.");
        }
        continue;
      }
      if (allocation.amount.lte(0)) {
        throw new Error("A legacy allocation has a non-positive amount. No cutover was performed.");
      }
      baselineEvents.push({
        organizationId: tenant.organizationId,
        allocationId: allocation.id,
        amount: allocation.amount,
        effectiveAt: allocation.payment.receivedAt > cutoverAt ? allocation.payment.receivedAt : cutoverAt,
        actorUserId: tenant.userId,
        sourceType: "LEGACY_BASELINE",
        sourceId,
      });
      const currency = allocation.payment.currency;
      baselineAmountsByCurrency.set(currency, (baselineAmountsByCurrency.get(currency) ?? new Prisma.Decimal(0)).plus(allocation.amount));
    }

    if (baselineEvents.length > 0) {
      await tx.customerPaymentAllocationEvent.createMany({ data: baselineEvents });
    }
    const updated = await tx.organization.updateMany({
      where: { id: tenant.organizationId, customerAllocationEventsCutoverAt: null },
      data: {
        customerAllocationEventsCutoverAt: cutoverAt,
        customerAllocationEventsBaselineEventCount: baselineEvents.length,
      },
    });
    if (updated.count !== 1) {
      throw new Error("Customer allocation event history was initialized by another request. Refresh and retry.");
    }

    await tx.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "finance.customer_allocation_history.initialized",
        entityType: "Organization",
        entityId: tenant.organizationId,
        metadata: {
          cutoverAt: cutoverAt.toISOString(),
          baselineEventCount: baselineEvents.length,
          baselineAmountsByCurrency: Object.fromEntries([...baselineAmountsByCurrency.entries()].map(([currency, amount]) => [currency, amount.toString()])),
          verifiedAllocationCount: allocations.length - baselineEvents.length,
          totalAllocationCount: allocations.length,
        },
      },
    });

    return {
      cutoverAt,
      baselineEventCount: baselineEvents.length,
      baselineAmountsByCurrency: Object.fromEntries([...baselineAmountsByCurrency.entries()].map(([currency, amount]) => [currency, amount.toString()])),
      verifiedAllocationCount: allocations.length - baselineEvents.length,
      totalAllocationCount: allocations.length,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 20000 }));
}
