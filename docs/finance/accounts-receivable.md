# Accounts receivable

Padda's accounts-receivable workspace tracks issued customer invoices, receipt allocations, unapplied receipts and outstanding balances.

## Customer receipts

- A receipt is recorded against an active customer in the current organization.
- Receipt numbers are unique within an organization.
- A receipt can allocate to multiple invoices belonging to that same customer, provided the invoice currency matches the receipt currency.
- Only issued or partially paid invoices can receive allocations.
- Allocations cannot exceed the invoice's remaining balance or the amount received.
- Duplicate invoice allocations within one receipt are rejected.
- Any unallocated amount remains as customer advances / unapplied cash. It is not silently assigned to an invoice.
- Previously unapplied funds can later be allocated to open invoices for the same customer and currency. Each application is checked against the receipt's remaining unapplied balance and the invoice's outstanding balance.
- Each application carries a stable request reference so a retry after a timeout returns the existing result rather than applying the funds twice.
- Receipt recording, invoice status updates, ledger posting and audit event creation occur in one serializable transaction.

## Ledger treatment

A customer receipt debits the configured cash account. Amounts allocated at receipt time credit accounts receivable; unallocated amounts credit customer advances. A later application debits customer advances and credits accounts receivable without recording another cash movement. Each application has its own source-linked operational journal and audit event. Application request references make retries idempotent.

## Balances and currency

Invoice paid amounts are calculated from receipt allocations. Outstanding balances are invoice totals less allocations. Overdue status is based on calendar days after the invoice due date and excludes settled invoices. The aging schedule separates current/not-yet-due balances, 1–30, 31–60, 61–90 and over-90-day balances. An invoice due today remains current. Invoices without a due date remain in the current bucket until a due date is assigned. Aging is summarized independently by currency; different currencies are never combined.

Receivables summaries are grouped by currency. Balances in different currencies are never added together into a single displayed total. Exchange-rate revaluation and foreign-currency translation are separate accounting functions and are not implied by this summary.

## Access

Viewing invoices and receipts requires finance-read permission. Recording and allocating customer receipts requires finance-manage permission. All records are tenant-scoped.

## Current limitations

The workspace supports recording and allocating receipts, but does not currently provide a statutory debt-collection workflow, automated bank-feed matching, foreign-exchange revaluation, or customer statement delivery.


## Aging export

The receivables workspace provides a protected CSV export containing invoice/customer identifiers, issue and due dates, currency, invoice total, allocated receipts, outstanding amount, days overdue and aging bucket. The export uses the same tenant-scoped invoice and allocation calculations as the on-screen report. It is intended for operational analysis and does not combine balances across currencies.

## Customer receipt export

A protected CSV export is available for the customer receipt register. It includes receipt identifiers, customer, date, currency, payment method, reference, received amount, total allocated amount, unapplied amount, and invoice-level allocation rows. Receipts without allocations remain visible in the export. The export is tenant-scoped, requires finance-read permission, and applies spreadsheet formula-injection protection.


## Immutable customer allocation events (foundation)

Customer receipt allocations now write a separate append-only event for every allocation delta. Each event stores the organization, allocation, positive Decimal amount, accounting-effective timestamp, recording timestamp, acting Padda user, and source/idempotency reference. Initial allocations use the receipt's `receivedAt` (the receipt journal posting date); later applications use the application journal posting timestamp. Event creation occurs in the same serializable transaction as the cumulative allocation update and journal posting.

The cumulative `CustomerPaymentAllocation.amount` remains the operational current-balance projection. It is not an authoritative historical balance. Existing allocation rows do not yet have a trustworthy event backfill: their current amounts may include increases made after their original `createdAt`. A future reviewed rollout must create opening-balance events at a documented cutover timestamp, preserve the cutover boundary per organization, and verify event sums against the cumulative projection before historical reconciliation can be enabled. Until that work is complete, historical subledger reconciliation remains disabled.

Events are append-only by application convention; reversal/deallocation workflows must add explicit compensating events rather than update or delete prior events. The current product has no deallocation path.

A finance manager can initialize the organization's event-history coverage from the Finance reconciliation workspace. The operation runs in one serializable transaction: existing allocations with no events receive one LEGACY_BASELINE event at the cutover timestamp; allocations with existing events must have event totals exactly equal to their current cumulative amount. Any mismatch aborts the entire cutover. The organization stores the cutover timestamp and baseline event count; the audit event records baseline amounts separately by currency so unlike currencies are never added together. Historical reconciliation is available only for dates on or after the cutover date; dates before it remain blocked because legacy allocation changes cannot be reconstructed reliably. New receipt allocations cannot be backdated to a date before cutover, before their invoice issue date, or before the receipt date when applying an existing advance.

Supplier payment allocations are append-only and use the supplier payment's paidAt date as their accounting-effective date in historical AP reconciliation. Supplier payment dates earlier than their bill issue date are rejected. The AR/AP reconciliation uses a repeatable-read snapshot and compares each subledger with posted GL control balances. It remains an internal control report, not a statutory accounting sign-off. Database migration deployment remains gated on the separately reviewed initial schema baseline described in `docs/database/migrations.md`.
