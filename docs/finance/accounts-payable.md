# Accounts payable

Padda's Phase 1 accounts-payable workflow starts with supplier bills matched to goods received through approved purchase orders.

## Supplier bill workflow

1. Procurement records a goods receipt. Inventory is debited and goods received not invoiced (GRNI) is credited.
2. A finance user creates a supplier-bill draft against an unbilled receipt line.
3. The draft snapshots received quantity and purchase-order unit cost. A bill cannot exceed the quantity received and not already billed.
4. The supplier invoice reference is unique per supplier and organization.
5. Issuing the bill posts a source-linked operational journal atomically:
   - Debit GRNI for the matched goods subtotal.
   - Debit recoverable input tax for recoverable configured tax.
   - Capitalize non-recoverable configured purchase tax to inventory.
   - Credit accounts payable for the bill total.
6. Supplier bill and journal are tenant-scoped and audited.

## Configured input tax

Supplier bill lines can use an organization-owned tax code and an effective-dated tax rate. The code, rate, calculated amount and recoverability flag are snapshotted on the line. Withholding tax codes are rejected here because withholding is a supplier-payment deduction, not input tax. Manual bill-level tax remains available for compatibility and cannot be combined with configured line tax. Padda does not seed or assume statutory rates.

## Supplier payments and withholding

A payment can be allocated to one or more issued bills for the same supplier. Currency must match and allocations cannot exceed each bill's remaining balance. Without withholding, the journal debits accounts payable for allocations, debits supplier advances for any unallocated cash, and credits cash/bank for the payment amount.

For a configured withholding deduction:

- The selected code must be active, tenant-owned and classified as `WITHHOLDING`.
- Exactly one effective rate must exist on the payment date.
- The withholding base is the gross amount allocated to bills; the withholding amount is calculated with the shared Decimal tax calculator and snapshotted with the rate and code.
- The amount entered as the payment is the net cash remitted to the supplier. It must equal gross allocations less calculated withholding. Withholding is not permitted on an unallocated supplier advance.
- The journal debits accounts payable for the gross allocation, credits withholding tax payable for the deduction, and credits cash/bank for the net payment.
- Payment, allocations, journal and audit records are committed atomically. Duplicate payment posting is prevented by source-linked journal uniqueness.

The workspace exposes withholding-code selection and shows the withheld amount in recent payments. Withholding remittances are recorded against original supplier-payment deductions. Each remittance can allocate partially to one or more payment deductions, but an allocation cannot exceed the unremitted balance. A remittance date cannot precede the supplier payment date that created the withholding liability. The remittance posts a journal debiting withholding tax payable and crediting cash/bank; the remittance, allocations, journal and audit event are committed atomically. The outstanding withholding register is calculated from each original deduction less its remittance allocations. The current workspace supports one payment deduction per remittance form submission; the service supports up to 100 allocations per remittance. Supplier withholding certificates can be issued once per deduction. Each certificate stores an immutable snapshot of the organization and supplier names, supplier tax ID/address where recorded, original payment reference/date, tax code, rate, taxable base, amount and currency. Certificate numbering is supplied by the organization; duplicate certificate numbers and duplicate issuance for a payment are rejected. The payables workspace exposes issuance and a read-only certificate register. These records are internal evidence only: statutory certificate layouts, authority identifiers, electronic filing and jurisdiction-specific required fields are not asserted as compliant. No jurisdictional rate is preconfigured.

## Default ledger mappings

- GOODS_RECEIVED_NOT_INVOICED → starter account 2200
- INPUT_TAX_RECOVERABLE → starter account 1300
- ACCOUNTS_PAYABLE → starter account 2000
- WITHHOLDING_TAX_PAYABLE → starter account 2500 (seeded as a liability account and configurable in the general-ledger mapping workspace)
- SUPPLIER_ADVANCES → starter account 1400
- CASH → starter account 1000

Organizations can configure mappings in the general-ledger workspace. Mapped accounts must be active and have the expected account type.

## Current limitations

- The current workspace creates a bill draft from one receipt line at a time. Multi-line supplier bills, price variances, non-PO expense bills and supplier credit notes remain planned work.
- The workspace currently offers a single-bill allocation per payment form, although the service supports multiple allocations.
- The workspace now provides an authenticated, tenant-scoped CSV withholding schedule for a selected payment-date range. It includes supplier identifiers, original deduction snapshots, remittance allocations and references, outstanding balances, and certificate numbers. It is an operational reconciliation schedule, not a statutory tax return or electronic filing integration. The workspace also provides a period-based withholding liability reconciliation. It resolves the active `WITHHOLDING_TAX_PAYABLE` liability mapping, compares posted ledger movements with supplier-payment deduction and remittance journals, and compares the closing ledger balance with the deduction/remittance subledger. Results are currency-specific, tenant-scoped and read-only. Nonstandard journal postings to the mapped account are surfaced as movement variances for review; the report does not silently classify them as withholding transactions. The report is an internal control and does not determine statutory remittance deadlines or compliance.


### Printable withholding certificates

Finance readers can open an issued certificate from the withholding certificate register at `/workspace/finance/payables/certificates/{certificateId}/print`. The page rechecks the signed-in session, active tenant membership and `financeRead` permission, and fetches the certificate by both its ID and organization ID. It renders the stored snapshot rather than current supplier or tax-code data. The print control invokes the browser's print dialog and uses an A4 print stylesheet; users may save to PDF through their browser. The document clearly states that its layout is an internal record and does not claim statutory acceptance. A certificate from another organization returns not found.


### Withholding schedule export

Finance readers can export a CSV schedule from the payables workspace for a required payment-date range. The endpoint rechecks session, active tenant context and `financeRead` permission, filters by the tenant and selected dates, and includes the supplier tax ID where recorded, payment date, tax jurisdiction/code, snapshotted base and rate, gross withholding, remitted amount, remaining amount, certificate number and remittance references. The CSV uses quoted cells, formula-injection protection, a UTF-8 BOM and private no-store response headers. It is intended for internal reconciliation and preparation; it does not calculate statutory returns, validate filing obligations or submit data to a tax authority.


### Supplier withholding statements

Finance readers can export an individual supplier statement from the payables workspace by selecting a supplier and payment-date range. The tenant-scoped endpoint includes each withholding payment, its tax code and jurisdiction, snapshotted base/rate/deduction, associated remittance allocations and references, current outstanding amount, and certificate number. It provides currency-separated totals for taxable base, deductions, remittances and outstanding liability; currencies are never combined into a misleading single total. Supplier details and payments are resolved within the active organization, and the endpoint applies the same session, `financeRead`, CSV quoting, formula-injection protection and private no-store controls as the consolidated schedule.
