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

The schema is paired with transactional posting workflows for purchase receipts, opening stock, internal-use issues, sales dispatches, manual adjustments, warehouse transfers and physical-count reconciliation. Inventory-origin journals are posted atomically with their valuation events. FIFO issue allocations are persisted; transferred FIFO layers retain source-layer lineage. Database integration tests and an inventory-to-GL control reconciliation now cover the core posting paths. This is still not a production-ready migration package: deployable migrations, controlled opening-balance conversion and production database rollout review remain outstanding. The reconciliation is an internal control report, not a statutory valuation sign-off.

## Important safeguards

- Do not infer financial value from quantity alone. The StockMovement.unitCost field is input data; the valuation entry and cost-layer/pool updates are the financial record.
- Valued receipts and positive adjustments require an explicit non-negative unit cost. Physical-count surpluses also require a unit cost; shortages consume the current FIFO layers or weighted-average pool.
- Manual adjustment, transfer and reconciliation posting must keep quantity and valuation changes in the same database transaction.
- Backdated postings must either be rejected after a closed valuation period or trigger a controlled recalculation/reposting process.
- Negative stock must have an explicit organization policy. FIFO and moving average cannot reliably produce final issue costs when stock is negative without a defined provisional-cost and revaluation policy.
- Keep quantity posting and valuation posting atomic once the valuation engine is introduced.
- The valued-movement service validates the runtime movement type, rejects malformed or over-precision unit costs, and requires a valid timestamp before opening its transaction. Invalid inputs must not create a stock movement, valuation entry or cost-layer change.
- Valued movement, warehouse transfer and physical-count reconciliation inputs must parse quantities and costs as finite decimals with at most four fractional places. Transfers validate their movement timestamp before opening a transaction; malformed values must fail before stock or valuation records are written.
- Approved purchase-order goods receipts post Inventory against Goods Received Not Invoiced, and sales dispatches post Cost of Goods Sold against Inventory in their source transactions. Opening-stock receipts are available only through the dedicated opening-stock workflow and post Inventory against a tenant-configurable opening-balance clearing equity account. The clearing account is a temporary migration/setup balance and must be reviewed and cleared to the entity's appropriate opening equity accounts; it is not a substitute for a reviewed opening trial balance. Manual stock issues are explicitly treated as internal use and post a tenant-configurable expense against Inventory. Manual positive/negative adjustments and physical-count variances post to the configured inventory adjustment gain/loss accounts. Warehouse-to-warehouse transfers preserve carrying value and ordinarily have no net general-ledger effect within one legal entity. Do not use generic unvalued stock-movement helpers for operational posting.
- Align accounting treatment and statutory reporting with the organization's applicable accounting framework and professional review.

## Implementation sequence

1. Costing policy schema and effective-dated history (implemented as foundation).
2. Pure FIFO and moving-average calculation engines with exhaustive unit tests.
3. Valuation subledger schema and migration.
4. Transactional valuation posting for purchase receipts, opening stock, internal-use issues and sales dispatches.
5. Warehouse transfers, manual adjustments and physical reconciliation valuation (application workflows implemented; integration verification outstanding).
6. Deployable migration history, opening-stock valuation/backfill and database integration tests.
7. Reports: inventory valuation, valuation movements and COGS reconciliation.
8. Controlled policy changes, returns and landed-cost allocation.
