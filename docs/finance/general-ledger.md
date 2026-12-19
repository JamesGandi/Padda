# General Ledger foundation

Padda's general ledger is the accounting system of record. It is tenant-scoped and uses double-entry journals; inventory valuation remains a separate operational subledger until explicit integration is implemented.

## Chart of accounts

- Each organization owns its account catalogue. Account codes are unique within that organization.
- Accounts have one of five types: asset, liability, equity, revenue, or expense.
- Parent accounts support reporting hierarchy. Control-account metadata is descriptive at this stage; automatic subledger reconciliation is not yet implemented.
- Accounts referenced by a journal must be active and belong to the current organization.

## Journal lifecycle

- Journal drafts contain 2–200 lines. Each line has either a positive debit or a positive credit, never both; amounts support up to four decimal places.
- A journal has one currency. Posting requires total debits to equal total credits and be greater than zero.
- Posting is a guarded DRAFT-to-POSTED transition. Posted journals are not edited or deleted through the service API.
- Corrections use a new posted reversal journal that swaps every debit and credit and links to the original. An original journal can be reversed only once.
- Optional source type and source ID are stored together and uniquely identify an originating event within an organization, providing a foundation for idempotent integrations.
- Journal creation, posting, and reversal are recorded in the organization audit log.

## Permissions

- `finance.ledger.read` allows viewing the chart of accounts and journal register.
- `finance.ledger.manage` allows account creation, journal drafting, posting, and reversal.
- Built-in Owner roles receive newly introduced permissions through the tenant permission-catalogue compatibility sync.

## Current boundary

The workspace supports a simple two-line draft-entry workflow and explicit posting. The ledger foundation does not yet automatically post invoices, customer receipts, goods receipts, dispatch cost of goods sold, or inventory adjustments. Those integrations must be explicit, idempotent, transactionally safe, and traceable to their source records. Inventory valuation is not itself a general-ledger trial balance.

The workspace now exposes the starter chart-of-accounts setup and a trial-balance view. The starter account set is deliberately conservative and is not a substitute for organization-specific accounting review; tax accounts are placeholders and no statutory tax rate is assumed. Trial-balance totals are calculated from posted journal lines only and are isolated by currency; the workspace defaults to NGN and lets users select currencies represented in the recent journal register.\n\n## Next accounting work

1. Add an idempotent starter chart of accounts, configurable per organization.
2. Add account balances and trial-balance/general-ledger queries from posted journal lines.
3. Define source-event mappings and transactional posting for invoices, customer receipts, and inventory valuation.
4. Add period controls, closing workflows, and reconciliation reports after the posting paths are proven.

## Operational source postings

Invoice issuance and customer receipts now create their posted general-ledger journals inside the same database transaction as the originating business event. Draft invoices and draft journals do not affect balances.

- Issued sales invoice: debit Accounts receivable (1100), credit Sales revenue (4000), and credit Output tax payable (2100) only for the tax amount snapshotted on the invoice.
- Customer receipt: debit Cash and cash equivalents (1000); credit Accounts receivable (1100) for allocated funds; credit Customer advances and unapplied receipts (2300) for any unallocated balance.
- Goods receipt: debit Inventory (1200) and credit Goods received not invoiced (2200) for the received purchase-order quantity at its recorded unit cost. This recognizes inventory before the supplier bill is entered.
- Inventory dispatch: debit Cost of goods sold (5000) and credit Inventory (1200) for the actual FIFO or weighted-average issue value. Zero-value dispatches do not create a zero-value journal.
- Each generated journal carries a source type and source ID protected by the organization-scoped unique key. The journal, business state change, and audit events commit or roll back together.

These are initial default account-code mappings from the starter chart. Organizations with a customized chart still need an explicit account-mapping settings interface before this flow should be treated as fully configurable. Payment-method-specific bank accounts, tax jurisdiction configuration, supplier bills, GRNI, inventory/COGS journals, and period controls remain subsequent work.
