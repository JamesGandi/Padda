import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { seedStarterChartOfAccounts } from "./general-ledger";
import { allocateCustomerPayment, recordCustomerPayment } from "./accounts-receivable";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("immutable customer allocation events", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("records initial and subsequent allocation deltas with accounting dates and actor provenance", async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({ data: { email: "ar-events-" + suffix + "@example.invalid" } });
    userIds.push(user.id);
    const organization = await prisma.organization.create({ data: { name: "AR event tenant", slug: "ar-events-" + suffix } });
    organizationIds.push(organization.id);
    const membership = await prisma.membership.create({ data: { organizationId: organization.id, userId: user.id, status: "ACTIVE", joinedAt: new Date() } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: user.id, membershipId: membership.id, permissions: new Set([PERMISSIONS.financeManage, PERMISSIONS.financeRead, PERMISSIONS.ledgerManage, PERMISSIONS.ledgerRead]) };
    await seedStarterChartOfAccounts(tenant);
    const customer = await prisma.customer.create({ data: { organizationId: organization.id, code: "AR-EVENT-C1", name: "AR event customer" } });
    const order = await prisma.salesOrder.create({ data: { organizationId: organization.id, customerId: customer.id, orderNumber: "AR-EVENT-SO1", currency: "NGN", subtotal: "100", total: "100" } });
    const invoice = await prisma.salesInvoice.create({ data: { organizationId: organization.id, customerId: customer.id, salesOrderId: order.id, invoiceNumber: "AR-EVENT-INV1", status: "ISSUED", currency: "NGN", issueDate: new Date(), dueDate: new Date(Date.now() + 86400000), issuedAt: new Date(), subtotal: "100", taxTotal: "0", total: "100" } });
    const receivedAt = new Date();
    const payment = await recordCustomerPayment(tenant, { customerId: customer.id, paymentNumber: "AR-EVENT-PAY1", amount: "100", currency: "NGN", paymentMethod: "BANK_TRANSFER", receivedAt: receivedAt.toISOString(), allocations: [{ invoiceId: invoice.id, amount: "40" }] });
    const initial = await prisma.customerPaymentAllocationEvent.findMany({ where: { organizationId: organization.id, allocation: { paymentId: payment.id } } });
    expect(initial).toHaveLength(1);
    expect(initial[0].amount.toString()).toBe("40");
    expect(initial[0].effectiveAt.toISOString()).toBe(receivedAt.toISOString());
    expect(initial[0].actorUserId).toBe(user.id);
    expect(initial[0].sourceType).toBe("CUSTOMER_PAYMENT");
    await allocateCustomerPayment(tenant, { paymentId: payment.id, applicationId: "ar-event-apply-0001", allocations: [{ invoiceId: invoice.id, amount: "30" }] });
    const events = await prisma.customerPaymentAllocationEvent.findMany({ where: { organizationId: organization.id, allocation: { paymentId: payment.id } }, orderBy: { effectiveAt: "asc" } });
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.amount.toString())).toEqual(["40", "30"]);
    expect(events[1].sourceType).toBe("CUSTOMER_PAYMENT_ALLOCATION");
    expect(events[1].sourceId).toBe(payment.id + ":ar-event-apply-0001");
    const allocation = await prisma.customerPaymentAllocation.findFirstOrThrow({ where: { organizationId: organization.id, paymentId: payment.id, invoiceId: invoice.id } });
    expect(allocation.amount.toString()).toBe("70");
    const eventTotal = events.reduce((sum, event) => sum.plus(event.amount), new Prisma.Decimal(0));
    expect(eventTotal.toString()).toBe(allocation.amount.toString());
  });
});
