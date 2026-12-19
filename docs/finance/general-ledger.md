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
