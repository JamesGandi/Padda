# Accounts payable

Padda's Phase 1 accounts-payable workflow begins with supplier bills matched to goods already received through approved purchase orders.

## Current workflow

1. Procurement records a goods receipt. Inventory is debited and goods received not invoiced (GRNI) is credited.
2. A finance user creates a supplier-bill draft against an unbilled receipt line.
3. The draft snapshots the received quantity and purchase-order unit cost. A bill cannot exceed the quantity received and not already billed.
4. The supplier invoice reference is unique per supplier and organization.
5. Issuing the bill posts a source-linked operational journal in the same transaction:
   - Debit GRNI for the matched goods subtotal.
   - Debit input tax recoverable for the entered tax amount, when non-zero.
   - Credit accounts payable for the bill total.
6. The supplier bill and journal are tenant-scoped and audited.

## Important controls and current limitations

- Only received goods from purchase orders belonging to the selected supplier can be billed.
- Bill currency must match the purchase order currency.
- The matched unit cost is inherited from the goods receipt so the GRNI clearing value reconciles exactly to the inventory receipt value.
- Tax is entered as an amount; Padda does not assume a statutory rate.
- Draft bills do not post to the ledger. Issuance is the posting event.
- The current workspace creates a draft from one receipt line at a time. Multi-line supplier bills, price variances, non-PO expense bills, supplier credit notes, supplier payment allocation, and bank reconciliation remain planned Phase 1 work.
- Supplier payments can be recorded against issued bills. Allocations reduce each bill's outstanding balance, and unallocated amounts are posted as supplier advances. Payments are source-linked and audited.

## Default ledger mappings

- GOODS_RECEIVED_NOT_INVOICED → starter account 2200
- INPUT_TAX_RECOVERABLE → starter account 1300
- ACCOUNTS_PAYABLE → starter account 2000

Organizations can configure these mappings in the general-ledger workspace. The mapped account must be active and have the expected account type.
## Supplier payments

A payment can be allocated to one or more issued bills for the same supplier. The payment currency must match each bill currency, and allocations cannot exceed either the payment amount or each bill's remaining balance. The journal debits accounts payable for allocated amounts, debits supplier advances for any unallocated amount, and credits cash/bank for the full payment. Payment allocations, journal posting and audit records are committed atomically. The current workspace offers a single-bill allocation per payment form; the service supports multiple bill allocations.
