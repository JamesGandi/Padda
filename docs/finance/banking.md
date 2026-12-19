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

## Reconciliation boundary

The current implementation provides the bank account register, statement import, transaction history and unmatched queue. Matching statement lines against posted ledger activity, recording reconciliation decisions, and calculating reconciled balances remain the next development step. No imported row is represented as reconciled until that workflow is implemented.
