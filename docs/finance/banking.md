# Bank accounts and statement imports

Padda Phase 1 includes tenant-scoped bank account registers and statement transaction imports.

## Bank account setup

Users with finance management permission can register a bank account with:
- Internal display name and bank name.
- Only the final four account digits (the full account number is not stored).
- ISO currency.
- An active asset ledger account.
- A non-zero opening balance requires an explicit posting date and active offset account. The bank asset is debited and the selected offset account credited in a source-linked operational journal, posted inside the same database transaction as bank-account creation. The posting date must fall in an open configured accounting period. A zero opening balance requires no journal.

The bank account is linked to the selected asset account in the organisation's chart of accounts. Account details are tenant-scoped and bank account creation is audited. The journal source key makes the opening posting idempotent, and both the journal and bank-account creation are audited. Do not enter a non-zero balance without a meaningful offset account: the offset represents the other side of the opening position and should be chosen by the organisation’s accountant.

## Statement import

The banking workspace accepts up to 500 CSV-style rows per import, in this order and without a header:

`date,description,reference,amount,currency,direction`

Direction is `DEBIT` or `CREDIT`. Each row must use a real calendar date in `YYYY-MM-DD` format and the bank account currency. Amounts are positive and limited to four decimal places. Statement references are unique per bank account and organisation; repeated rows with the same non-empty reference are skipped on import. Rows without a reference can be imported more than once, so users should provide stable statement references whenever possible.

Imported rows are stored as `UNMATCHED`. They do not create or alter ledger journals. This is deliberate: statement import is not the same as reconciliation, and no bank transaction should be silently posted to the ledger.

## Ledger matching

Finance managers can match an imported statement row to an existing posted general-ledger line. Candidate suggestions are limited to the bank account's linked asset account, the bank currency, the exact amount and the corresponding accounting side (a bank credit matches a ledger debit; a bank debit matches a ledger credit). The initial candidate search uses a three-calendar-day posting-date window.

Matching is always a user-confirmed action. A candidate must still be posted, belong to the same organisation, use the linked bank asset account and match the exact amount and direction at the moment the user confirms. Each ledger line can be linked to at most one statement transaction. Match decisions are timestamped and audited; duplicate or concurrent attempts are rejected.

## Reconciliation sessions

Finance managers can create a reconciliation session for a bank account and statement date range, entering the statement opening and closing balances. The start and end dates must each be real calendar dates in `YYYY-MM-DD` format; impossible dates such as `2026-02-30` are rejected. All imported rows for that account within the date range are attached to the session. A statement row can belong to only one session.

A session can be completed only when every included statement row is matched, every posted bank-ledger line in the period is linked to an imported statement row, and the closing balance equals the opening balance plus statement credits minus statement debits. Completion timestamps the included matched rows and records an audit event. Open sessions can be reviewed and completed later; a failed balance check or unmatched item on either side prevents completion.

For an open session, the workspace also lists posted bank-ledger lines in the period that have no linked statement row. These are review exceptions: they may represent missing statement imports, timing differences or posting errors. They are not automatically adjusted. Every item must be matched to a statement row before the session can be completed; the finance user must investigate and resolve each exception.

Sessions cannot overlap for the same bank account. Each imported statement row is checked against existing reconciliation periods independently. This prevents late rows from entering an active period without incorrectly rejecting a batch merely because its earliest and latest dates surround a separate reconciliation period. A completed session is not a substitute for review of missing transactions that never appeared in the imported statement, nor does it create journals for bank fees or interest. Importing or matching a row never creates a journal automatically.


## Complete review lists

The banking workspace returns the full set of imported statement transactions and ledger-side unmatched exceptions for the selected account or reconciliation period. Imports are still submitted in batches of at most 500 rows, but the review screens do not silently truncate the accumulated records at an arbitrary display limit. This is important because an omitted item could otherwise be mistaken for a fully reviewed reconciliation.


## Dedicated ledger accounts per bank account

Each registered bank account must link to its own dedicated GL asset account. Account creation rejects a second bank account linked to the same asset account. The statement matching workflow also checks for duplicate links before suggesting or confirming a match, so legacy duplicate configuration cannot cause a statement row to be matched against another bank account's ledger activity. Correct duplicate configurations by assigning distinct bank asset accounts before matching. Match-date windows use UTC calendar arithmetic to avoid server-local timezone shifts.
