# Bank accounts and statement imports

Padda Phase 1 includes tenant-scoped bank account registers and statement transaction imports.

## Bank account setup

Users with finance management permission can register a bank account with:
- Internal display name and bank name.
- Only the final four account digits (the full account number is not stored).
- ISO currency.
- An active asset ledger account.
- Opening balance.

The bank account is linked to the selected asset account in the organisation's chart of accounts. Account details are tenant-scoped and bank account creation is audited.

## Statement import

The banking workspace accepts up to 500 CSV-style rows per import, in this order and without a header:

`date,description,reference,amount,currency,direction`

Direction is `DEBIT` or `CREDIT`. Each row must use the bank account currency. Statement references are unique per bank account and organisation; repeated rows with the same non-empty reference are skipped on import. Rows without a reference can be imported more than once, so users should provide stable statement references whenever possible.

Imported rows are stored as `UNMATCHED`. They do not create or alter ledger journals. This is deliberate: statement import is not the same as reconciliation, and no bank transaction should be silently posted to the ledger.

## Ledger matching

Finance managers can match an imported statement row to an existing posted general-ledger line. Candidate suggestions are limited to the bank account's linked asset account, the bank currency, the exact amount and the corresponding accounting side (a bank credit matches a ledger debit; a bank debit matches a ledger credit). The initial candidate search uses a three-calendar-day posting-date window.

Matching is always a user-confirmed action. A candidate must still be posted, belong to the same organisation, use the linked bank asset account and match the exact amount and direction at the moment the user confirms. Each ledger line can be linked to at most one statement transaction. Match decisions are timestamped and audited; duplicate or concurrent attempts are rejected.

A matched row is not yet a fully reconciled bank statement. Formal reconciliation sessions, statement opening/closing balance checks, unmatched/duplicate review, and controlled bank-fee or interest postings remain separate work. Importing or matching a row never creates a journal automatically.
