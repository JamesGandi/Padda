import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

export type SalesOrderLineInput = { productId?: string; description?: string; quantity: string; unitPrice: string };
export type CreateSalesOrderInput = { customerId: string; orderNumber: string; notes?: string; lines: SalesOrderLineInput[] };

export class SalesOrderNumberUnavailableError extends Error {
  constructor() { super("A sales order with this number already exists in the organization."); this.name = "SalesOrderNumberUnavailableError"; }
}

function decimal(value: string, label: string, allowZero: boolean) {
  let result: Prisma.Decimal;
  try { result = new Prisma.Decimal(value); } catch { throw new Error(`${label} must be a valid decimal.`); }
  if (!result.isFinite() || (allowZero ? result.lt(0) : result.lte(0))) throw new Error(`${label} must be ${allowZero ? "non-negative" : "positive"}.`);
  return result;
}

/** Creates a draft commercial document only; it never changes stock or accounting ledgers. */
export async function createSalesOrder(tenant: TenantContext, input: CreateSalesOrderInput) {
  assertPermission(tenant, PERMISSIONS.salesManage);
  const orderNumber = input.orderNumber.trim().toUpperCase();
  if (!orderNumber || orderNumber.length > 64) throw new Error("Order number must contain between 1 and 64 characters.");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error("A sales order must contain between 1 and 100 lines.");
  const normalizedLines = input.lines.map((line) => ({
    productId: line.productId?.trim() || null,
    description: line.description?.trim() || "",
    quantity: decimal(line.quantity, "Quantity", false),
    unitPrice: decimal(line.unitPrice, "Unit price", true),
  }));
  const productIds = Array.from(new Set(normalizedLines.flatMap((line) => line.productId ? [line.productId] : [])));
  try {
    return await prisma.$transaction(async (tx) => {
      const [customer, organization, products] = await Promise.all([
        tx.customer.findFirst({ where: { id: input.customerId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } }),
        tx.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
        tx.product.findMany({ where: { id: { in: productIds }, organizationId: tenant.organizationId, isActive: true }, select: { id: true, name: true } }),
      ]);
      if (!customer) throw new Error("Active customer not found in this organization.");
      if (!organization) throw new Error("Organization not found.");
      if (products.length !== productIds.length) throw new Error("One or more products are unavailable in this organization.");
      const productNames = new Map(products.map((product) => [product.id, product.name]));
      const lines = normalizedLines.map((line, index) => {
        const description = line.description || (line.productId ? productNames.get(line.productId) : "") || "";
        if (!description || description.length > 240) throw new Error("Each order line needs a description of at most 240 characters.");
        return { organizationId: tenant.organizationId, lineNumber: index + 1, productId: line.productId, description, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.quantity.mul(line.unitPrice) };
      });
      const subtotal = lines.reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0));
      const order = await tx.salesOrder.create({
        data: { organizationId: tenant.organizationId, customerId: customer.id, orderNumber, currency: organization.currency, notes: input.notes?.trim() || null, subtotal, total: subtotal },
      });
      await tx.salesOrderLine.createMany({ data: lines.map((line) => ({ ...line, salesOrderId: order.id })) });
      await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "sales.order.draft_created", entityType: "SalesOrder", entityId: order.id, metadata: { orderNumber: order.orderNumber, customerId: customer.id, lineCount: lines.length, total: subtotal.toString(), currency: organization.currency } } });
      return tx.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { customer: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" }, include: { reservation: true } }, dispatches: { include: { lines: true } } },
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new SalesOrderNumberUnavailableError();
    throw error;
  }
}

export async function listSalesOrders(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.salesRead);
  return prisma.salesOrder.findMany({
    where: { organizationId: tenant.organizationId },
    include: { customer: { select: { id: true, code: true, name: true } }, lines: { orderBy: { lineNumber: "asc" }, include: { reservation: true } }, dispatches: { include: { lines: true } } },
    orderBy: [{ createdAt: "desc" }, { orderNumber: "asc" }], take: 100,
  });
}