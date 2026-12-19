# Phase 1 — Padda Foundation + Enterprise ERP

## Objective

Establish Padda's core architecture and deliver a useful, secure enterprise ERP. The ERP is the first product built on Padda's foundation; it is not coupled to the separate AI interface project.

## Product scope

### Foundation

- Padda ID and authentication
- User profiles
- Organization creation and management
- Memberships and invitations
- Personal and organizational workspaces
- Workspace switching
- Role-based permissions
- Adaptive, Classic and Custom experience preferences
- Multi-tenant database architecture
- Audit logs
- Security and privacy controls
- File and document foundations
- Notifications
- API foundations
- Basic AI integration architecture

### Enterprise ERP

- Business dashboard
- Products and services
- Customers
- Suppliers
- Sales
- Purchases
- Inventory
- Invoices
- Expenses
- Basic accounting
- Financial reports
- User and employee management
- Approval workflows

## Architecture decisions

1. **Modular monolith first.** Keep one deployable application with explicit domain boundaries. Split services only when scale, reliability or team ownership makes it necessary.
2. **One Padda identity per person.** A user identity is independent of organization membership. Memberships grant scoped access to organizations; they do not create separate identities.
3. **Personal and organizational contexts are distinct.** Personal settings and files must not be confused with organization-owned records. Workspace switching must re-check authorization server-side.
4. **Experience modes are preferences.** Adaptive, Classic and Custom are modes within one product, not separate applications. Custom mode will progressively expose configurable layout and navigation settings.
5. **Tenant isolation is enforced in services and database relations.** A client-supplied organization ID or workspace selector is never authorization.
6. **Operational and financial records are auditable.** Inventory movements and valuation postings are transactional; future sales, procurement and finance workflows must preserve traceability.
7. **AI is permission-aware and assistive.** AI integrations must use the same authorization boundaries as the user and must not silently execute high-impact business actions.

## Delivery sequence

### Foundation track

1. Verified identity and account lifecycle (registration/sign-in, email verification, recovery, sessions)
2. User profile and personal preferences
3. Personal workspace and organization workspace context
4. Membership invitations, acceptance, suspension and removal
5. Organization switching and role administration
6. Audit history, security controls and session management
7. File metadata/storage abstraction and document permissions
8. Notification outbox and delivery adapters
9. Versioned API foundations and scoped API credentials
10. AI integration boundary with explicit permissions and human confirmation for consequential actions

### ERP track

1. Inventory, product/service catalogue and valuation
2. Customers and suppliers as shared master records
3. Procurement requests, purchase orders, receiving and supplier bills
4. Sales quotations, orders, delivery and customer invoices
5. Expenses and payment recording
6. Chart of accounts, journals, posting rules and period controls
7. Financial and operational reports
8. Employees and approval workflows
9. Business dashboard based on verified operational and financial data

These tracks can progress in parallel where dependencies permit. For example, procurement receiving will reuse inventory valuation, while the accounting module will later reconcile subledger postings to the general ledger.

## Current implementation status

### Implemented foundations

- PostgreSQL multi-tenant schema and organization membership model
- Server-managed database sessions and active-organization membership verification
- Organization creation for the verified current session
- Role and permission scaffolding
- User profile fields (name and image URL)
- Personal experience-mode preference storage and settings page (Adaptive, Classic, Custom); full adaptive UI behavior remains future work
- Identity-owned private personal workspace record and home page, separate from organization membership and data, with navigation between personal and organization workspaces
- Personal profile editing for display name; account email remains read-only pending verified email lifecycle
- Active organization switching for users with multiple active memberships, with server-side membership verification
- Tenant-scoped organization member directory with `members.read` permission enforcement
- Secure invitation records with hashed, seven-day single-use tokens; acceptance requires a matching account with a verified email, assigns the invited role transactionally and writes audit events
- Administrator invitation issuance UI with role selection, one-time share link, and session-bound acceptance page; email delivery and production sign-in remain unconnected
- Pending invitation summaries that never expose token hashes or bearer tokens
- Organization role and permission review page with tenant-scoped role data and member/invitation counts
- Custom-role permission editor with immutable system roles, tenant-scoped grant replacement, self-lockout protection and audit events
- Guarded organization member role replacement service and workspace controls, with final-Owner protection, self-lockout prevention, system-role assignment restrictions and audit events
- Guarded member suspension/reactivation service and workspace controls, with self-suspension and final-active-Owner protections plus audit events
- Pending invitation revocation control, with server-side tenant and permission checks
- Tenant-scoped member removal service and administrator control, preserving the person's Padda identity and other organization memberships; protects self-removal and the final active Owner, and records an audit event (integration test added; CI pending)
- Tenant-scoped audit history query and administrator page, protected by a dedicated `audit.read` permission (integration test added; CI pending)
- Organization and user audit-event foundation, with a permission-gated organization audit history view

### Implemented ERP capabilities

- Product and warehouse management
- Stock movement ledger and stock balances
- FIFO and moving weighted-average costing, including product overrides
- Transactional valued receipts, issues, transfers and physical-count reconciliation
- Opening stock entry
- Inventory valuation summary by product and warehouse
- PostgreSQL integration tests covering FIFO and weighted-average receipt, transfer and issue paths

### Still required before Phase 1 is complete

- Production-ready Padda ID authentication provider and complete account lifecycle
- Production verified-email issuance and verification flow (the verified timestamp is currently a trusted prerequisite, not a live verification service)
- Email delivery and administrator-facing invitation issuance; revocation controls are implemented but require end-to-end validation
- Expand personal workspace with its own data domains and richer unified workspace switcher; current private workspace foundation and navigation are implemented
- Invitation issuance and delivery; member removal implementation and integration coverage are committed, pending CI validation
- Role permission grant editing UI is implemented for custom roles; system roles remain immutable and grant changes are protected and audited
- Reviewed, checked-in database migration history
- Secure file upload/download workflows, object-storage adapter and malware/content validation (tenant-scoped document metadata, permission definitions and read-only document register are now implemented)
- Notification delivery
- Versioned API and scoped credentials
- Basic permission-aware AI integration boundary
- Dedicated expense workflows and complete financial statements; employee directory foundations and reusable approval workflows are now implemented, with payroll, leave administration and deeper HR workflows still outstanding
- Broader dashboard analytics beyond the permission-aware operational snapshot
- Broader tenant-isolation, concurrency, security and end-to-end tests

## Release discipline

A feature is not considered complete merely because a page exists. It must have server-side authorization, tenant-safe data access, validation, auditability where appropriate, tests, and a clear failure path. Database changes require reviewed migrations before production deployment. Until authentication, migrations, monitoring, backups and operational controls are complete, Padda remains a development build and must not hold production business data.


## Customer and supplier master data

The Phase 1 foundation now includes separate organization-owned Customer and Supplier records. Each directory has dedicated read/manage permissions, tenant-scoped unique codes and search, validated contact fields, audit events for creation and archival, and archive-instead-of-delete behavior. These records are the master-data foundation for subsequent sales, invoicing, procurement, and accounts-payable workflows. The current first release supports create, edit, search, and archive with audit history. Bulk import, duplicate detection across contact details, and transaction linkage remain subsequent work.

## Sales order foundation

- Tenant-scoped customer sales orders with organization-unique order numbers, decimal-safe line calculations, active-customer and active-product validation, and audit events.
- Draft order workspace and permission-checked server action.
- Draft creation deliberately does not reserve stock, dispatch goods, issue invoices, or post revenue. Confirmation, reservation and fulfilment remain separate workflows.

## Procurement foundation

- Tenant-scoped supplier purchase orders with organization-unique order numbers, decimal-safe line calculations, active-supplier and active-product validation, and audit events.
- Draft purchase order workspace and permission-checked server action.
- Draft creation deliberately does not receive stock or post supplier liabilities.
- Draft purchase orders can be approved or cancelled through tenant-scoped, permission-checked state transitions. Each transition is atomic, only applies to a DRAFT order, and writes an audit event. Approval does not itself receive stock or post supplier liabilities.
- Goods receipts support partial and final quantities, require an approved/partially received order, an active warehouse and outstanding product lines, and reject over-receipt.
- Each receipt number is organization-unique; receipt creation, stock movement, FIFO layer or moving-average balance update, valuation entry, PO status update and audit event commit in one serializable transaction with bounded retry.
- Received inventory is valued using the product costing override or organization default (FIFO or moving weighted average). Goods receipt does not post supplier liabilities; supplier bills and general-ledger posting remain separate workflows.
## Sales confirmation and stock reservations

- Draft sales orders can be confirmed against an active organization warehouse. Confirmation verifies the order is still a draft and checks available physical stock after subtracting active reservations.
- Product quantities are reserved per sales-order line in a tenant-scoped reservation ledger. Service-only lines do not reserve inventory.
- Reservation and order confirmation are committed together in a serializable transaction with bounded retry. Insufficient stock prevents confirmation; physical stock movements and inventory valuation remain unchanged.
- Cancelling a draft or confirmed order atomically releases its active reservations and records an audit event. Released reservations remain in the ledger for traceability.
- Dispatch is deliberately not implemented by confirmation: a later fulfilment workflow must consume reservations and post valued stock issues atomically.
## Sales dispatch and fulfilment

- Confirmed product lines are fulfilled through explicit dispatch records tied to their original sales order lines and stock reservations.
- A dispatch may fulfil part of a reserved line; the reservation tracks fulfilled quantity and remains active only for its outstanding balance.
- Dispatch posting creates an ISSUE stock movement and matching inventory valuation entry in one serializable transaction.
- FIFO dispatch consumes oldest available cost layers and records layer allocations; weighted-average dispatch reduces the moving-average quantity and value pool.
- Dispatch records retain warehouse, order-line, reservation, and stock-movement traceability. A sales order becomes COMPLETED only after every reserved product line is fully fulfilled.
- Cancelling a partially fulfilled confirmed order releases only the remaining active reservation; already dispatched goods and valuation records remain intact.
- Customer invoicing, receivables, revenue recognition, tax treatment, and general-ledger posting remain separate controls and are not implied by dispatch.
## Customer invoicing foundation

- Draft invoices can be created only from quantities already dispatched against the same tenant's sales order; service lines and undispatched quantities cannot be billed through this workflow.
- Invoice numbers are unique within an organization. Invoice lines snapshot description, unit price, quantity and the explicitly supplied tax rate so later order edits do not rewrite issued documents.
- Issuance rechecks unbilled dispatch quantities inside a serializable transaction. Only issued, partially paid or paid invoices consume billable quantities; draft invoices are revalidated at issue time to prevent concurrent overbilling.
- Partial invoicing is supported across multiple invoices for a dispatch line. Subtotal, tax and total use decimal arithmetic with four-place monetary rounding.
- Tax rate is explicitly supplied per invoice line and defaults to zero; no jurisdiction-specific rate is assumed. Tax configuration, exemptions and compliance workflows remain future work.
- Invoice issuance is audited and does not yet post accounts receivable, revenue, tax liabilities, customer payments or general-ledger entries. Those require a separate accounting subledger and posting workflow.

## Accounts receivable foundation

- Customer receipts are tenant-scoped records with unique organization-level receipt numbers, currency, payment method, received date and optional external reference.
- Receipts can be allocated to one or more issued invoices belonging to the same customer and organization. Allocation currency must match invoice currency; allocations cannot exceed either the receipt amount or an invoice outstanding balance.
- Partial allocations move invoices to PARTIALLY_PAID; fully allocated invoices move to PAID. Draft and void invoices cannot receive payments.
- Unallocated receipt value remains explicitly visible as unapplied cash; it is not silently assigned to invoices or recognized as revenue.
- Receivables balances are calculated from invoice totals less payment allocations. Overdue status is derived from due date and outstanding balance.
- Receipt creation, allocations and invoice status updates are atomic and audited. Payment recording does not yet create bank reconciliation entries, cashbook postings, revenue recognition or general-ledger journals.

## Business dashboard foundation

- The organization workspace now presents an operational snapshot using tenant-scoped counts from the product catalogue, customer and supplier directories, sales orders, purchase orders, invoices, supplier bills and posted journals.
- Each metric is queried only when the active member has the corresponding read permission. Unauthorized module counts are omitted rather than exposed as zero, so the dashboard does not leak the existence or volume of records outside a member's role.
- The dashboard is a first operational overview, not yet a financial analytics report. Monetary totals, trends, cash-flow measures and configurable widgets remain future work and must use reconciled, permission-checked data.
- Integration coverage verifies that permitted metrics are returned and unauthorized metrics are withheld.


## Document foundation

The first document-management increment adds organization-scoped document metadata with an opaque storage key, original filename, media type, byte size, optional SHA-256 checksum and lifecycle status (pending, available, quarantined or deleted). Document metadata is linked to the uploading Padda identity and indexed within its organization. Dedicated `documents.read` and `documents.manage` permissions are defined. The workspace now has a permission-aware document register that lists metadata only and deliberately does not expose storage keys or public file URLs.

This is not yet a complete upload/download system. The next increments must add a private object-storage adapter, server-generated storage keys, upload size/type validation, content scanning/quarantine, authorized download streaming or short-lived signed access, lifecycle cleanup, audit events and integration tests. No document should be publicly addressable by default.


### Document metadata lifecycle increment

- Added a tenant-scoped archive operation guarded by `documents.manage`; it writes a `document.archived` audit event and retains the metadata tombstone.
- Added a manager-only Archive control to the document register.
- Added shared metadata validation for a conservative allowlist of document types, path-safe filenames and a 25 MB per-file ceiling.
- Added unit tests for normalization, invalid names, unsupported types and size boundaries.

The archive operation does not yet delete stored bytes. Physical cleanup must be coordinated with a private storage adapter and retention policy. The metadata validator is not a content scanner; files must not become downloadable until a trusted scanning workflow marks them clean. Upload and download remain unimplemented.


## People and employee directory

The Phase 1 People module now provides tenant-scoped employee records independent of Padda login identities and organization memberships. Employee profiles capture an organization-unique employee number, name, optional work contact details, job title, department, employment type, start date and optional linked Padda identity. Directory access and management use dedicated `employees.read` and `employees.manage` permissions. Creation and status transitions are audited. Employment status supports active, on-leave and terminated states; termination records an end date, and terminated records cannot be reactivated. Payroll, leave balances, attendance, benefits, employee self-service and statutory HR reporting remain outside this first directory slice and require separate workflows.


### Employee profile maintenance increment

- Employee managers can edit active and on-leave employee profile details (name, contact information, job title, department, employment type and start date) without changing the organization-unique employee number or linked Padda identity.
- Profile updates are tenant-scoped, permission-checked and audited. Terminated employment records are retained as historical records and cannot be edited or reactivated.
- Start dates are validated as real calendar dates rather than accepting JavaScript date normalization (for example, an impossible day in a month).
- Integration coverage exercises successful edits, tenant-scoped not-found behavior and invalid calendar dates.
