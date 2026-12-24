# General Ledger foundation

Padda's general ledger is the accounting system of record. It is tenant-scoped and uses double-entry journals. Inventory valuation remains a detailed operational subledger, with source-linked summary postings into the general ledger.

## Chart of accounts

- Each organization owns its account catalogue. Account codes are unique within that organization.
- Accounts have one of five types: asset, liability, equity, revenue, or expense.
- Parent accounts support reporting hierarchy. AR/AP and inventory control accounts now have read-only subledger reconciliation reports that surface variances without creating automatic adjustments.
- Accounts referenced by a journal must be active and belong to the current organization.
- The starter chart includes cash, receivables, inventory, tax, payables, GRNI, customer advances, equity, revenue, COGS, and operating expenses.

## Journal lifecycle

- Journal drafts contain 2–200 lines. Each line has either a positive debit or a positive credit, never both; amounts support up to four decimal places.
- Manually entered journal posting dates must be real calendar dates in `YYYY-MM-DD` form; impossible dates and locale-dependent formats are rejected.
- Chart-account creation and manual journal-draft creation commit their records and audit events atomically. Account and parent-account checks run inside the same serializable transaction as account creation; journal account checks, draft creation and audit logging likewise share a serializable transaction. A failed audit write therefore rolls back the associated ledger record.
- A journal has one currency. Posting requires total debits to equal total credits and be greater than zero.
- Posting is a guarded DRAFT-to-POSTED transition. Posted journals are not edited or deleted through the service API.
- Corrections use a new posted reversal journal that swaps every debit and credit and links to the original. An original journal can be reversed only once.
- Optional source type and source ID are stored together and uniquely identify an originating event within an organization.
- Journal creation, posting, reversal, and operational source postings are recorded in the organization audit log.

## Operational source postings

Operational postings run in the same database transaction as their originating business event. If either side fails, the transaction rolls back.

- Issued sales invoice: debit Accounts receivable (1100), credit Sales revenue (4000), and credit Output tax payable (2100) only for the tax amount snapshotted on the invoice.
- Customer receipt: debit Cash and cash equivalents (1000); credit Accounts receivable (1100) for allocated funds; credit Customer advances and unapplied receipts (2300) for any unallocated balance.
- Goods receipt: debit Inventory (1200) and credit Goods received not invoiced (2200) for received purchase-order quantities at their recorded unit cost.
- Inventory dispatch: debit Cost of goods sold (5000) and credit Inventory (1200) for actual FIFO or weighted-average issue value. Zero-value dispatches do not create zero-value journals.
- Verified opening stock: debit Inventory (1200) and credit the tenant-configured inventory opening-balance clearing equity account. The clearing account must be reviewed and cleared as part of the entity opening-balance process.
- Manual internal-use issue: debit the tenant-configured internal inventory-use expense account and credit Inventory (1200) for the actual FIFO or weighted-average issue value. Sales dispatches must use the sales-order dispatch workflow instead.
- Manual adjustments and physical-count variances: post the inventory value change against the tenant-configured adjustment gain or loss account. A warehouse transfer within one legal entity moves carrying value between warehouse pools and has no net GL posting.
- Each generated journal carries a source type and source ID protected by the organization-scoped unique key, supporting safe retries and traceability.
- Operational journal creation validates every line independently: exactly one positive debit or credit, finite non-negative values and no more than four decimal places. Journal identity, source and description fields are also validated before posting. Configured mapping targets are checked against the mapping's required account type at posting time, guarding against stale or inconsistent configuration. If a configured mapping points to an inactive account, posting fails explicitly; it never silently falls back to the default account code.
- A retry for an already-posted organization/source pair returns the existing journal instead of creating a second posting. The caller must keep the source business-state change and journal posting in the same transaction.
- Operational posting purposes are mapped to active organization-owned ledger accounts. The starter chart seeds defaults, and authorized finance administrators can change mappings in the ledger workspace. Mapping account types are validated (for example, revenue mappings must point to revenue accounts).

These are initial default account-code mappings from the starter chart. Organizations with customized charts still need an account-mapping settings interface before the flows are fully configurable. Payment-method-specific bank accounts and jurisdiction-specific tax configuration are also pending.

## Permissions

- `finance.ledger.read` allows viewing the chart of accounts and journal register.
- `finance.ledger.manage` allows account creation, journal drafting, posting, and reversal.
- Built-in Owner roles receive newly introduced permissions through the tenant permission-catalogue compatibility sync.

## Current boundary and next work

The finance workspace supports starter chart setup, a currency-specific trial balance, journal register, two-line draft entry, explicit posting, and reversal support in the service layer. The next accounting priorities are immutable AR allocation history for historical reconciliation, full inventory opening-balance migration controls, tax settlement and withholding remittance workflows, and integrated close controls.

Control-account reconciliation remains an internal control report; do not treat it as a complete statutory accounting or period-close system. Tax rates are snapshotted on invoices and no statutory rate is hardcoded.

## Financial statement reporting

The finance reporting workspace provides tenant-scoped management views derived only from posted journal entries, filtered by a selected ISO currency:

- Income statement revenue and expense account balances for a selected date range, with net profit or loss.
- Balance sheet asset, liability and equity account balances through the selected end date.
- Cumulative unclosed earnings are shown separately and included in the balance-sheet check because fiscal-period closing and retained-earnings transfer are not yet implemented.
- The calculation uses decimal arithmetic and excludes draft journals and journals in other currencies.
- The report is a management view, not a statutory financial statement. Fiscal-period controls, tax reporting, consolidation, formal closing and subledger reconciliation remain outstanding.


## Financial report export

The financial reports page provides a CSV export for the selected date range and currency. The export uses the same tenant-scoped, permission-checked posted-ledger calculation as the on-screen report. It includes revenue, expenses, asset, liability and equity account rows, plus period profit, cumulative unclosed earnings and the balance-sheet difference.

The CSV response is marked private and non-cacheable, includes a UTF-8 BOM for spreadsheet compatibility, and neutralizes formula-leading account text. It remains a management report export; it does not imply tax, statutory, consolidation or fiscal-close readiness.


## Accounting periods and posting controls

Organizations can generate a persisted, organization-scoped fiscal-year record with twelve linked consecutive monthly accounting periods from a first-of-month start date. Fiscal-year and period date ranges are checked for overlap; generation is atomic, so a conflict creates neither the fiscal-year record nor partial periods. The fiscal-year record has a unique name within its organization and stores the exact start/end dates. The finance workspace now shows a fiscal-year register with each year's date range and linked-period count, plus a read-only year-end readiness assessment. It checks for twelve configured monthly periods, exact consecutive-month coverage of the full fiscal-year date range, all monthly periods closed, no draft journals, no overlapping open bank reconciliations and no unmatched bank statement transactions. Each linked month is independently open/closable. This establishes fiscal-year identity and period grouping, but annual close, retained-earnings transfer and statutory year-end workflow are not yet implemented.

Organizations can define non-overlapping accounting periods with explicit start and end dates. A read-only close-readiness assessment checks for draft journals, open bank reconciliations whose date ranges overlap the period, and unmatched bank statement transactions dated within the period. The UI disables closing while any check is unresolved. Closing and reopening remain permission-gated and recorded in the organization audit log; the close service independently enforces the draft-journal rule.

Once an organization has configured its first accounting period, every journal posting (including reversal journals) must have a posting date inside a configured OPEN period. Dates outside configured periods and dates inside CLOSED periods are rejected. Organizations with no configured periods retain the legacy posting behaviour during rollout; administrators should configure periods before relying on period-based posting controls.

The year-end readiness assessment is advisory and read-only; it does not mark the fiscal year closed or generate closing journals. A separate read-only closing preview now calculates the proposed revenue and expense clearing lines for a selected currency, resolves the retained-earnings account through the organization ledger mapping, and checks that the proposed journal balances. The starter chart maps `RETAINED_EARNINGS` to account 3100; finance administrators can change this to another active equity account. The preview does not create or post a journal. Draft creation, approval, execution, fiscal-year status transitions and reversal/reopen controls remain outstanding. This milestone provides posting-window controls, not a complete financial close. It does not yet generate closing journals, transfer retained earnings, finalize tax, or lock every non-ledger operational transaction. The schema change requires a reviewed migration baseline before production deployment; no production migration is implied by the schema update alone.


## Fiscal-year closing lifecycle

Fiscal years now have explicit `OPEN`, `CLOSING` and `CLOSED` states. Once all twelve monthly periods are closed and the readiness checks pass, a closing draft can be created only when an active `FISCAL_YEAR_CLOSE` approval workflow exists. Draft creation snapshots the balanced preview into a journal, moves the fiscal year to `CLOSING`, creates the approval request, notifies the first-step assignees and writes an audit event in one serializable transaction.

The normal journal-posting service refuses to post a fiscal-year closing journal unless it is the journal registered against that fiscal year and the associated approval request has reached `APPROVED`. Posting the approved closing journal and moving the fiscal year to `CLOSED` occur in the same transaction, with audit events for both journal posting and year closure. This prevents direct posting from bypassing the configured approval workflow.

If the approval workflow rejects the close, Padda deletes the still-draft closing journal, resets the fiscal year to OPEN and records an audit event so the close can be corrected and resubmitted. Reversal and reopening controls after a successful close remain a separate follow-up: the current lifecycle intentionally does not offer a way to reopen a closed fiscal year or reverse its posted closing journal. Fiscal-year close does not replace tax finalization, consolidation, statutory reporting or a reviewed production database migration.


## Approved fiscal-year reopening and reversal

A successfully closed fiscal year can be reopened only through an active `FISCAL_YEAR_REOPEN` approval workflow. The request is bound to the exact posted closing journal, requires a reason, prevents duplicate pending requests and notifies the configured first-step approvers. Approval alone does not reopen the year.

After final approval, an authorized ledger manager must reverse the exact closing journal using the existing linked journal-reversal service. For this special reversal only, the reversal date must fall inside the fiscal year being reopened; the approval is the explicit control that permits this otherwise-closed-period correction. The reversal and reopening of all twelve monthly periods are committed atomically. The original closing journal remains posted and linked to its reversing journal; neither is deleted or edited. The fiscal-year status returns to `OPEN`, and both approval and reversal are audited.

The closing-journal source reference is unique per closing attempt rather than per fiscal year, allowing a corrected fiscal year to be closed again after its prior closing journal has been reversed. The general-ledger journal register exposes the reversal action with an explicit journal number and posting date; fiscal-year closing reversals are subject to the approved reopening guard. Reclosing still requires all monthly periods to be closed and a new closing approval. Reopening does not bypass the standard journal reversal controls for other journal types.


## Tax configuration foundation

The finance workspace now includes a tenant-scoped tax code register. Each code stores a unique organization-level code, name, jurisdiction label, tax classification (VAT, GST, sales tax, withholding or other), recoverability metadata and active status. Tax rates are separate effective-dated records; historical rates are retained rather than overwritten. Rate creation rejects overlapping date ranges for the same tax code, and rate resolution requires exactly one active effective rate for the transaction date. Configuration changes are permission-checked and audited.

The shared tax calculation helper uses Prisma Decimal arithmetic, supports tax-exclusive and tax-inclusive amounts, validates rates from 0 through 100 percent and rounds calculated currency amounts to four decimal places. Sales invoice draft lines can now select an organization tax code; the applicable effective rate is re-resolved on invoice issue date and the resulting rate and amount are stored on the invoice line as a historical snapshot. Legacy manual percentage entry remains available. Issuing invoices posts the tax amount to the configured output-tax ledger mapping. Supplier bills can now select an organization tax code per received-goods line. The effective rate is resolved against the supplier bill date and the rate, amount and recoverability flag are stored on the bill line as an auditable snapshot. Recoverable input tax is debited to the input-tax ledger mapping; non-recoverable configured tax is capitalized to the inventory asset mapping rather than treated as a recoverable tax asset or left in GRNI. Legacy manually entered bill-level tax remains supported and is treated as recoverable input tax for compatibility; it cannot be combined with configured line tax codes. Withholding settlement, jurisdiction-specific exemptions and compound tax, tax-account reconciliation, tax periods and return filing are not yet implemented. No statutory rate is seeded or assumed. Organizations must verify rates and treatment with their relevant tax authority before operational use.


## Accounts-payable and accounts-receivable control reconciliation

The finance domain exposes a read-only subledger-to-general-ledger reconciliation for accounts payable and accounts receivable. At a selected UTC date boundary, it compares issued supplier bills and customer invoices, less allocations recorded by that date, with the corresponding posted control-account balance. The report resolves the active tenant's ACCOUNTS_PAYABLE liability and ACCOUNTS_RECEIVABLE asset mappings and refuses to proceed when either mapping is missing or has the wrong account type.

The calculation runs in a repeatable-read transaction and keeps each requested currency separate. It uses Decimal arithmetic and returns the document count, subledger balance, control-account balance, variance and a reconciliation flag for each control account. A non-zero variance is reported for investigation; the report does not silently create adjusting journals or classify unrelated manual postings. It is an internal control report, not a substitute for review of timing differences, foreign-exchange revaluation or statutory financial statements.


**Historical coverage:** customer allocation history must be explicitly initialized by a finance manager before AR/AP reconciliation is available. Legacy cumulative AR allocations are represented by opening events at the recorded cutover timestamp; dates before the cutover remain unavailable. Any existing event history that does not exactly match its cumulative allocation row aborts initialization. Subsequent AR allocations use immutable effective-dated events, while AP allocations use the supplier payment's accounting-effective paidAt date. Future dates are rejected. The report remains a read-only internal control, not a statutory accounting sign-off.


## Inventory valuation-to-GL reconciliation

The finance reconciliation workspace compares the signed inventory valuation subledger with the posted inventory asset balance for one currency at a time. The calculation uses a repeatable-read database snapshot and exact Decimal arithmetic. It includes asset-side lines from inventory-origin journals (purchase receipts, sales dispatches, opening stock, internal-use issues, manual adjustments and physical-count reconciliation) so historical source postings remain visible if an organization changes its current inventory account mapping. Direct manual postings to the currently mapped inventory account are also included and therefore surface as a variance when they do not have a corresponding valuation event.

The report is current-balance only; it does not offer historical inventory snapshots or automatic adjusting journals. A non-zero variance requires investigation of source transactions, manual journals, mapping changes, opening balances and any legacy unvalued stock. The report does not establish that opening stock has been fully migrated or that every historical inventory movement is valued. A production opening-balance conversion and reviewed database migration remain necessary before treating inventory values as authoritative for statutory reporting.
