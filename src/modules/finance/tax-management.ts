import "server-only";
import { Prisma, TaxType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/tenant";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";

export type CreateTaxCodeInput = {
  code: string;
  name: string;
  jurisdiction: string;
  taxType?: TaxType;
  isRecoverable?: boolean;
};

function validDate(value: string, label: string) {
  const date = new Date(value + "T00:00:00.000Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(label + " must be a valid YYYY-MM-DD date.");
  }
  return date;
}

function validRate(value: string) {
  let rate: Prisma.Decimal;
  try { rate = new Prisma.Decimal(value); } catch { throw new Error("Tax rate must be a valid number."); }
  if (!rate.isFinite() || rate.lt(0) || rate.gt(100) || rate.decimalPlaces() > 4) {
    throw new Error("Tax rate must be between 0 and 100 percent, with no more than four decimal places.");
  }
  return rate;
}

export async function createTaxCode(tenant: TenantContext, input: CreateTaxCodeInput) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  const jurisdiction = input.jurisdiction.trim();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,19}$/.test(code)) throw new Error("Tax code must be 2–20 letters, numbers, dots, underscores, or hyphens.");
  if (name.length < 2 || name.length > 120) throw new Error("Tax name must be between 2 and 120 characters.");
  if (jurisdiction.length < 2 || jurisdiction.length > 120) throw new Error("Jurisdiction must be between 2 and 120 characters.");
  try {
    const taxCode = await prisma.taxCode.create({
      data: { organizationId: tenant.organizationId, code, name, jurisdiction, taxType: input.taxType ?? TaxType.OTHER, isRecoverable: Boolean(input.isRecoverable) },
    });
    await prisma.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.tax_code.created", entityType: "TaxCode", entityId: taxCode.id, metadata: { code, jurisdiction, taxType: taxCode.taxType, isRecoverable: taxCode.isRecoverable } } });
    return taxCode;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("A tax code with this code already exists.");
    throw error;
  }
}

export async function addTaxRate(tenant: TenantContext, input: { taxCodeId: string; rate: string; effectiveFrom: string; effectiveTo?: string }) {
  assertPermission(tenant, PERMISSIONS.financeManage);
  const rate = validRate(input.rate);
  const effectiveFrom = validDate(input.effectiveFrom, "Effective-from date");
  const effectiveTo = input.effectiveTo ? validDate(input.effectiveTo, "Effective-to date") : null;
  if (effectiveTo && effectiveTo < effectiveFrom) throw new Error("Effective-to date cannot be before effective-from date.");
  return prisma.$transaction(async (tx) => {
    const taxCode = await tx.taxCode.findFirst({ where: { id: input.taxCodeId, organizationId: tenant.organizationId, isActive: true }, select: { id: true, code: true } });
    if (!taxCode) throw new Error("Active tax code not found in this organization.");
    const overlap = await tx.taxRate.findFirst({
      where: { organizationId: tenant.organizationId, taxCodeId: taxCode.id,
        effectiveFrom: { lte: effectiveTo ?? new Date("9999-12-31T23:59:59.999Z") },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFrom } }],
      }, select: { id: true },
    });
    if (overlap) throw new Error("Tax rate effective dates cannot overlap an existing rate for this tax code.");
    const created = await tx.taxRate.create({ data: { organizationId: tenant.organizationId, taxCodeId: taxCode.id, rate, effectiveFrom, effectiveTo } });
    await tx.auditEvent.create({ data: { organizationId: tenant.organizationId, actorUserId: tenant.userId, action: "finance.tax_rate.created", entityType: "TaxRate", entityId: created.id, metadata: { taxCodeId: taxCode.id, taxCode: taxCode.code, rate: rate.toString(), effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null } } });
    return created;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listTaxCodes(tenant: TenantContext) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  return prisma.taxCode.findMany({
    where: { organizationId: tenant.organizationId },
    include: { rates: { orderBy: { effectiveFrom: "desc" } } },
    orderBy: [{ jurisdiction: "asc" }, { code: "asc" }],
    take: 500,
  });
}

export async function resolveTaxRate(tenant: TenantContext, taxCodeId: string, transactionDate: Date) {
  assertPermission(tenant, PERMISSIONS.financeRead);
  if (!Number.isFinite(transactionDate.getTime())) throw new Error("Transaction date is invalid.");
  const code = await prisma.taxCode.findFirst({ where: { id: taxCodeId, organizationId: tenant.organizationId, isActive: true }, select: { id: true } });
  if (!code) throw new Error("Active tax code not found in this organization.");
  const rates = await prisma.taxRate.findMany({
    where: { organizationId: tenant.organizationId, taxCodeId: code.id, effectiveFrom: { lte: transactionDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: transactionDate } }] },
    orderBy: { effectiveFrom: "desc" }, take: 2,
  });
  if (rates.length !== 1) throw new Error(rates.length ? "Tax configuration contains overlapping effective rates." : "No tax rate is effective for this transaction date.");
  return rates[0];
}

/** Calculates tax with Decimal arithmetic. Amounts are rounded to four currency decimals. */
export function calculateTax(input: { amount: string; rate: string; inclusive?: boolean }) {
  let amount: Prisma.Decimal;
  try { amount = new Prisma.Decimal(input.amount); } catch { throw new Error("Taxable amount must be a valid number."); }
  if (!amount.isFinite() || amount.lt(0) || amount.decimalPlaces() > 4) throw new Error("Taxable amount must be non-negative with no more than four decimal places.");
  const rate = validRate(input.rate);
  const factor = rate.div(100);
  const subtotal = input.inclusive ? amount.div(new Prisma.Decimal(1).plus(factor)) : amount;
  const tax = (input.inclusive ? amount.minus(subtotal) : subtotal.mul(factor)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  const net = subtotal.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  return { net, tax, gross: net.plus(tax).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP), rate, inclusive: Boolean(input.inclusive) };
}
