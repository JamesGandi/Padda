import { InventoryCostingMethod, Prisma } from "@prisma/client";
import {
  addFifoLayer,
  consumeFifo,
  issueAtMovingAverage,
  receiveAtMovingAverage,
  type CostLayer,
  type MovingAverageState,
} from "./costing";

export type ReceiptValuation = {
  method: InventoryCostingMethod;
  quantityDelta: Prisma.Decimal;
  valueDelta: Prisma.Decimal;
  fifoLayers: CostLayer[];
  movingAverage: MovingAverageState & { averageUnitCost: Prisma.Decimal };
};

/** Pure receipt valuation. Persistence and authorization belong to the posting service. */
export function valueReceipt(input: {
  method: InventoryCostingMethod;
  layers: readonly CostLayer[];
  movingAverage: MovingAverageState;
  layerId: string;
  quantity: Prisma.Decimal;
  unitCost: Prisma.Decimal;
}): ReceiptValuation {
  const value = input.quantity.mul(input.unitCost);
  if (input.method === InventoryCostingMethod.FIFO) {
    const fifoLayers = addFifoLayer(input.layers, {
      id: input.layerId,
      remainingQuantity: input.quantity,
      unitCost: input.unitCost,
    });
    return {
      method: input.method,
      quantityDelta: input.quantity,
      valueDelta: value,
      fifoLayers,
      movingAverage: {
        ...input.movingAverage,
        averageUnitCost: input.movingAverage.quantity.isZero()
          ? new Prisma.Decimal(0)
          : input.movingAverage.inventoryValue.div(input.movingAverage.quantity),
      },
    };
  }

  const next = receiveAtMovingAverage(
    input.movingAverage,
    input.quantity,
    input.unitCost,
  );
  return {
    method: input.method,
    quantityDelta: input.quantity,
    valueDelta: value,
    fifoLayers: input.layers.map((layer) => ({ ...layer })),
    movingAverage: {
      quantity: next.quantity,
      inventoryValue: next.inventoryValue,
      averageUnitCost: next.averageUnitCost,
    },
  };
}

export type IssueValuation = {
  method: InventoryCostingMethod;
  quantityDelta: Prisma.Decimal;
  valueDelta: Prisma.Decimal;
  fifoLayers: CostLayer[];
  allocations: Array<{
    layerId: string;
    quantity: Prisma.Decimal;
    unitCost: Prisma.Decimal;
    value: Prisma.Decimal;
  }>;
  movingAverage: MovingAverageState & { issueUnitCost: Prisma.Decimal };
};

/** Pure issue valuation; refuses negative stock rather than inventing a cost. */
export function valueIssue(input: {
  method: InventoryCostingMethod;
  layers: readonly CostLayer[];
  movingAverage: MovingAverageState;
  quantity: Prisma.Decimal;
}): IssueValuation {
  if (input.method === InventoryCostingMethod.FIFO) {
    const result = consumeFifo(input.layers, input.quantity);
    return {
      method: input.method,
      quantityDelta: input.quantity.negated(),
      valueDelta: result.totalCost.negated(),
      fifoLayers: result.layers,
      allocations: result.allocations,
      movingAverage: { ...input.movingAverage, issueUnitCost: new Prisma.Decimal(0) },
    };
  }

  const result = issueAtMovingAverage(input.movingAverage, input.quantity);
  return {
    method: input.method,
    quantityDelta: input.quantity.negated(),
    valueDelta: result.issueValue.negated(),
    fifoLayers: input.layers.map((layer) => ({ ...layer })),
    allocations: [],
    movingAverage: {
      quantity: result.quantity,
      inventoryValue: result.inventoryValue,
      issueUnitCost: result.issueUnitCost,
    },
  };
}
