import { Prisma } from "@prisma/client";

export type CostLayer = {
  id: string;
  remainingQuantity: Prisma.Decimal;
  unitCost: Prisma.Decimal;
};

export type FifoConsumption = {
  layers: CostLayer[];
  allocations: Array<{
    layerId: string;
    quantity: Prisma.Decimal;
    unitCost: Prisma.Decimal;
    value: Prisma.Decimal;
  }>;
  totalCost: Prisma.Decimal;
};

function positiveQuantity(value: Prisma.Decimal, label: string) {
  if (!value.isFinite() || value.lte(0)) {
    throw new Error(`${label} must be a positive finite decimal.`);
  }
}

function nonNegativeCost(value: Prisma.Decimal, label: string) {
  if (!value.isFinite() || value.lt(0)) {
    throw new Error(`${label} must be a non-negative finite decimal.`);
  }
}

/** Adds a receipt layer without changing the existing FIFO layer order. */
export function addFifoLayer(
  layers: readonly CostLayer[],
  layer: CostLayer,
): CostLayer[] {
  positiveQuantity(layer.remainingQuantity, "Layer quantity");
  nonNegativeCost(layer.unitCost, "Layer unit cost");
  if (layers.some((existing) => existing.id === layer.id)) {
    throw new Error("FIFO layer IDs must be unique.");
  }
  return [...layers.map((item) => ({ ...item })), { ...layer }];
}

/**
 * Consumes oldest available FIFO layers first. The input is not mutated.
 * Insufficient stock is rejected; provisional negative-stock costing is not
 * silently invented by this calculation primitive.
 */
export function consumeFifo(
  layers: readonly CostLayer[],
  requestedQuantity: Prisma.Decimal,
): FifoConsumption {
  positiveQuantity(requestedQuantity, "Consumption quantity");
  let remaining = requestedQuantity;
  let totalCost = new Prisma.Decimal(0);
  const nextLayers = layers.map((layer) => ({ ...layer }));
  const allocations: FifoConsumption["allocations"] = [];

  for (const layer of nextLayers) {
    if (!layer.remainingQuantity.isFinite() || layer.remainingQuantity.lt(0)) {
      throw new Error("FIFO layer quantity must be a non-negative finite decimal.");
    }
    nonNegativeCost(layer.unitCost, "Layer unit cost");
    if (remaining.isZero()) break;
    if (layer.remainingQuantity.isZero()) continue;

    const quantity = Prisma.Decimal.min(layer.remainingQuantity, remaining);
    const value = quantity.mul(layer.unitCost);
    layer.remainingQuantity = layer.remainingQuantity.minus(quantity);
    remaining = remaining.minus(quantity);
    totalCost = totalCost.plus(value);
    allocations.push({ layerId: layer.id, quantity, unitCost: layer.unitCost, value });
  }

  if (!remaining.isZero()) {
    throw new Error("Insufficient FIFO stock to fulfil consumption.");
  }

  return { layers: nextLayers, allocations, totalCost };
}

export type MovingAverageState = {
  quantity: Prisma.Decimal;
  inventoryValue: Prisma.Decimal;
};

export type MovingAverageReceipt = MovingAverageState & {
  averageUnitCost: Prisma.Decimal;
};

export type MovingAverageIssue = MovingAverageState & {
  issueUnitCost: Prisma.Decimal;
  issueValue: Prisma.Decimal;
};

/** Adds a receipt at its actual cost and recalculates the moving average. */
export function receiveAtMovingAverage(
  state: MovingAverageState,
  quantity: Prisma.Decimal,
  unitCost: Prisma.Decimal,
): MovingAverageReceipt {
  positiveQuantity(quantity, "Receipt quantity");
  nonNegativeCost(unitCost, "Receipt unit cost");
  if (!state.quantity.isFinite() || state.quantity.lt(0) ||
      !state.inventoryValue.isFinite() || state.inventoryValue.lt(0)) {
    throw new Error("Moving-average state must be finite and non-negative.");
  }
  if (state.quantity.isZero() && !state.inventoryValue.isZero()) {
    throw new Error("Zero on-hand quantity cannot have a non-zero inventory value.");
  }

  const nextQuantity = state.quantity.plus(quantity);
  const nextValue = state.inventoryValue.plus(quantity.mul(unitCost));
  return {
    quantity: nextQuantity,
    inventoryValue: nextValue,
    averageUnitCost: nextValue.div(nextQuantity),
  };
}

/** Issues stock at the current moving average, preserving remaining value. */
export function issueAtMovingAverage(
  state: MovingAverageState,
  quantity: Prisma.Decimal,
): MovingAverageIssue {
  positiveQuantity(quantity, "Issue quantity");
  if (!state.quantity.isFinite() || state.quantity.lt(0) ||
      !state.inventoryValue.isFinite() || state.inventoryValue.lt(0)) {
    throw new Error("Moving-average state must be finite and non-negative.");
  }
  if (state.quantity.isZero() && !state.inventoryValue.isZero()) {
    throw new Error("Zero on-hand quantity cannot have a non-zero inventory value.");
  }
  if (quantity.gt(state.quantity)) {
    throw new Error("Insufficient moving-average stock to fulfil issue.");
  }

  const issueUnitCost = state.quantity.isZero()
    ? new Prisma.Decimal(0)
    : state.inventoryValue.div(state.quantity);
  const issueValue = quantity.eq(state.quantity)
    ? state.inventoryValue
    : issueUnitCost.mul(quantity);
  const nextQuantity = state.quantity.minus(quantity);
  const nextValue = state.inventoryValue.minus(issueValue);

  return {
    quantity: nextQuantity,
    inventoryValue: nextQuantity.isZero() ? new Prisma.Decimal(0) : nextValue,
    issueUnitCost,
    issueValue,
  };
}
