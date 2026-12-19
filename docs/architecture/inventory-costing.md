# Inventory costing architecture

## Decision

Padda supports both FIFO and moving weighted-average costing. Organizations choose a default method; a product may override that default. New organizations default to moving weighted average, but this is a configurable product default, not an accounting recommendation for every entity or jurisdiction.

The selected method affects inventory valuation and cost of goods sold. It does not change the physical stock ledger: receipts, issues, transfers and reconciliations remain quantity events.

## Scope and valuation pool

The initial valuation scope is a product at a warehouse. This keeps warehouse-level stock and value reconcilable and gives transfers explicit source and destination treatment. The valuation engine must preserve total value across a transfer; it must not treat a transfer as a new purchase.

Moving weighted average is recalculated on valued inbound events within that product/warehouse pool. FIFO consumes the oldest available cost layers in that pool. A transfer under FIFO carries the consumed source-layer cost composition to the destination; a weighted-average transfer carries the source pool's carrying value per unit.

## Policy rules

- Organization default: FIFO or WEIGHTED_AVERAGE.
- Product override: optional; when absent, the organization default applies.
- Policy changes are prospective and effective-dated. They must not silently rewrite posted historical valuation or COGS.
- A change that requires opening-balance conversion or revaluation must be previewed, approved by an authorized finance role, and recorded with its reason and valuation impact.
- Historical policy records are retained. Application services must prevent destructive edits to policies already used by posted valuation.
- Specific identification can be added later for individually tracked/high-value goods without changing the physical movement ledger.

## Valuation data model

The Prisma schema now defines the persistence foundation:
1. Valuation entries linked one-to-one to stock movements, with signed quantity/value deltas, currency, method snapshot and posting timestamp.
2. FIFO cost layers with original/remaining quantity, unit cost, source movement and warehouse.
3. FIFO consumption allocations linking outbound valuation entries to source layers.
4. Moving-average pool state per product/warehouse, including carrying quantity, inventory value and average unit cost.
5. Reversal linkage so corrections can be represented as new entries rather than editing historical valuation rows.

This is a schema foundation, not yet an operational valuation subledger. Deployable migrations, transactional posting services, transfer-layer lineage enforcement, and database-backed tests are still outstanding. No financial valuation report should use these tables until posting and reconciliation rules are implemented and tested.

## Important safeguards

- Do not infer financial value from quantity alone. The existing optional StockMovement.unitCost is input data, not a complete valuation subledger.
- Do not permit uncosted receipts to silently create zero-value inventory. Define a controlled missing-cost workflow before enabling financial valuation.
- Backdated postings must either be rejected after a closed valuation period or trigger a controlled recalculation/reposting process.
- Negative stock must have an explicit organization policy. FIFO and moving average cannot reliably produce final issue costs when stock is negative without a defined provisional-cost and revaluation policy.
- Keep quantity posting and valuation posting atomic once the valuation engine is introduced.
- Align accounting treatment and statutory reporting with the organization's applicable accounting framework and professional review.

## Implementation sequence

1. Costing policy schema and effective-dated history (implemented as foundation).
2. Pure FIFO and moving-average calculation engines with exhaustive unit tests.
3. Valuation subledger schema and migration.
4. Transactional valuation posting for receipts and issues.
5. Warehouse transfers and physical reconciliation valuation.
6. Reports: inventory valuation, valuation movements and COGS reconciliation.
7. Controlled policy changes, returns and landed-cost allocation.
