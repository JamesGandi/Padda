# Expense management

## Lifecycle

An expense claim is tenant-scoped and follows this lifecycle:

`DRAFT → PENDING_APPROVAL → APPROVED → REIMBURSED`

A draft can be cancelled before submission; cancellation preserves the record and writes an audit event. A submitted claim may instead end as `REJECTED`. Approval and reimbursement are separate financial events: approval recognizes the expense and the liability owed to the employee; reimbursement records the actual payment and clears that liability.

## Approval accounting

When the final approval step completes, Padda posts an operational journal in the same serializable database transaction as the approval outcome:

| Account | Debit | Credit |
| --- | ---: | ---: |
| Operating expenses (default 6000) | Claim amount | — |
| Employee reimbursements payable (2400) | — | Claim amount |

The expense journal uses source type `EXPENSE_APPROVAL` and the expense ID as its source ID. The source reference is unique per organization, making retries idempotent. If the journal cannot be posted, the approval transaction rolls back rather than leaving an approved claim without its accounting entry.

## Reimbursement accounting

A user with expense-management permission can record one or more partial payments against an approved claim. Each payment captures its payment number, method, optional reference, date, amount, currency and paying user. Payments cannot exceed the outstanding claim balance; the claim remains `APPROVED` until cumulative payments exactly equal the approved amount, then transitions to `REIMBURSED`.

The reimbursement journal is posted in the same transaction as the payment record and expense status change:

| Account | Debit | Credit |
| --- | ---: | ---: |
| Employee reimbursements payable (2400) | Claim amount | — |
| Cash and cash equivalents (default 1000) | — | Claim amount |

The reimbursement journal uses source type `EXPENSE_REIMBURSEMENT` and the payment ID as its source ID. A serializable transaction calculates the outstanding balance and prevents overpayment or concurrent duplicate settlement. Each payment has its own unique organization/payment-number constraint and its own idempotent journal source reference. A missing or inactive ledger account causes the complete payment transaction to roll back.

## Default ledger mappings

- `OPERATING_EXPENSE` → account 6000 (expense)
- `CASH` → account 1000 (asset)

The starter chart also creates account 2400 for employee reimbursements payable. Organizations can configure their cash and operating-expense mappings to match their chart of accounts.

## Permissions and tenant boundaries

Expense reads require `expenses.read`; draft creation, submission and reimbursement require `expenses.manage`. Approval decisions continue to use the generic approval permissions and configured workflow assignees. Expense and payment queries are scoped to the active organization. Operational journals are created through the caller's transaction and inherit the organization scope.

## Receipt attachments

Expense claims can link to documents already marked `AVAILABLE` in the same organization. Each link records the attaching user and timestamp. Attachment and detach events are written to the organization audit log. Attachments cannot be detached after submission, and a document from another organization or a document that is not available cannot be linked. The expense register displays linked receipt metadata without exposing storage keys or public file URLs. This is a metadata-linking workflow; end-user binary upload and authorized download are not yet implemented because the repository does not yet have a configured private object-storage adapter.

## Current scope and follow-up

The reimbursement workflow supports multiple partial payments and a final settlement per claim. Advance payments, claim amendments after submission, and formal reversal/refund workflows are not yet implemented. They must be designed as explicit financial events rather than silently editing posted history.
