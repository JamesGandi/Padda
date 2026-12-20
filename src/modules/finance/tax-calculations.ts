import { Prisma } from "@prisma/client";

function validRate(value: string) {
  let rate: Prisma.Decimal;
  try { rate = new Prisma.Decimal(value); } catch { throw new Error("Tax rate must be a valid number."); }
  if (!rate.isFinite() || rate.lt(0) || rate.gt(100) || rate.decimalPlaces() > 4) {
    throw new Error("Tax rate must be between 0 and 100 percent, with no more than four decimal places.");
  }
  return rate;
}

/** Calculates tax with Decimal arithmetic. Amounts are rounded to four currency decimals. */
export function calculateTax(input: { amount: string; rate: string; inclusive?: boolean }) {
  let amount: Prisma.Decimal;
  try { amount = new Prisma.Decimal(input.amount); } catch { throw new Error("Taxable amount must be a valid number."); }
  if (!amount.isFinite() || amount.lt(0) || amount.decimalPlaces() > 4) throw new Error("Taxable amount must be non-negative and have no more than four decimal places.");
  const rate = validRate(input.rate);
  const factor = rate.div(100);
  const subtotal = input.inclusive ? amount.div(new Prisma.Decimal(1).plus(factor)) : amount;
  const tax = (input.inclusive ? amount.minus(subtotal) : subtotal.mul(factor)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  const net = subtotal.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  return { net, tax, gross: net.plus(tax).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP), rate, inclusive: Boolean(input.inclusive) };
}
