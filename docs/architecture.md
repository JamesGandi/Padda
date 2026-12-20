# Padda architecture

## Product boundary

Padda is an independently owned enterprise resource planning product. ERPNext is a
reference for studying mature ERP workflows and capabilities, not a runtime
dependency, framework requirement or source-code base. Padda must be buildable,
deployable, upgraded and operated without ERPNext or Frappe.

Padda owns its application experience, domain rules, data model and ERP engine.
External infrastructure providers may be replaceable implementation details behind
narrow interfaces; business capabilities must not depend on an external ERP engine.

## Architecture approach

Padda is a **modular monolith**. Each domain owns its business rules, data access
and application interfaces. Shared infrastructure is provided through carefully
scoped libraries; cross-domain workflows are coordinated explicitly. Do not split
modules into independently deployed services until measured operational needs
justify the additional complexity.

### Core domains

- Platform: identity, organizations, workspaces, preferences, permissions, audit,
  documents, notifications and approvals
- Finance: chart of accounts, journals, periods, tax, withholding, receivables,
  payables, bank reconciliation and financial reporting
- Inventory: products, warehouses, stock movements, reservations and valuation
- Sales: customers, orders, dispatch, invoicing and customer payments
- Procurement: suppliers, purchase orders, receiving, supplier bills and payments
- People: employee records and workforce foundations
- Dashboard: operational summaries and cross-domain reporting

## Design principles

1. **Tenant isolation:** every tenant-owned record is scoped to a verified
   organization context; never trust a client-supplied tenant ID.
2. **Domain ownership:** modules expose intentional application interfaces rather
   than reaching into each other's internals.
3. **Ledger over mutable totals:** posted financial balances and inventory
   valuation must be derived from auditable entries or events.
4. **Transactional integrity:** related writes commit atomically; retryable
   operations should become idempotent.
5. **Consistent reporting:** multi-query financial reports use a consistent
   database snapshot and explicitly identify their reporting currency and period.
6. **Auditability:** important business actions record actor, organization,
   target and relevant metadata; posted accounting history is corrected through
   controlled reversal and replacement, not silent mutation.
7. **Replaceable infrastructure:** domain services depend on application
   interfaces, not directly on a specific identity provider, queue or cloud vendor.
8. **Progressive complexity:** ship a useful modular monolith before extracting
   services.
9. **Adaptive UX:** design responsive task flows for mobile and desktop, not just
   smaller desktop screens.
10. **Human-governed automation:** AI and automated workflows operate through
    ordinary permission checks, approval policies and auditable actions.

## Shared platform capabilities

Platform services should provide:
- Verified identity and session lifecycle, MFA-ready authentication boundaries.
- Organization membership, role-based authorization and tenant-scoped access.
- Auditable business events and security-relevant events.
- Private document storage with authorization at upload and download boundaries.
- Durable notification delivery with retries and user preferences.
- Versioned APIs, scoped credentials and idempotent write operations.
- Background processing with observable failures and safe retries.

## Financial and data integrity

- Use PostgreSQL constraints and tenant-aware foreign keys wherever applicable.
- Use fixed-precision decimal values for money and quantities; never binary
  floating-point arithmetic for financial calculations.
- Keep transaction currency distinct from organization base currency.
- Preserve the rate, source and effective date used for foreign-currency
  conversion when multi-currency accounting is introduced.
- Keep posted journal entries immutable and use reversal workflows.
- Read related report inputs under a consistent transaction isolation level.
- Review, test and version every production database migration.

## Delivery sequence

1. Stabilize CI, database migration discipline, tenant isolation and identity.
2. Complete inventory receiving, issuing, adjustment, valuation and reconciliation.
3. Complete sales, procurement, invoicing and payment workflows.
4. Complete double-entry finance, tax, withholding, multi-currency and reporting.
5. Complete secure document storage, notifications and durable background work.
6. Strengthen API, observability, performance and operational recovery.
7. Expand the remaining Phase 1 capabilities without introducing later-phase
   superapp scope before the ERP launch.

## Security and operations

Secrets belong in environment variables or a managed secret store. Production
requires HTTPS, secure sessions, least-privilege access, tested tenant isolation,
reviewed migrations, encrypted backups, tested restoration, monitoring and an
incident-response procedure.
