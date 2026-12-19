# Architecture

## Product boundary

NexusERP is a standalone ERP product. It owns the business application experience and its ERP domain capabilities. Identity, organization context, permissions and other application-level services are implemented locally for the current product.

Keep those services behind narrow interfaces. This avoids coupling business logic to one authentication provider or deployment model and leaves room for future platform evolution without introducing an external platform dependency now.

## Architecture approach

Begin as a **modular monolith**. Each domain owns its business rules, data access and application interfaces. Shared infrastructure is provided through carefully scoped libraries; cross-domain workflows are coordinated explicitly.

### Core domains

- Identity and access: users, sessions, organizations, memberships and roles
- Inventory: catalogue, warehouses, stock ledger and valuation
- Sales: customers, quotations, orders, fulfilment, invoicing and POS
- Procurement: suppliers, purchase orders and goods receiving
- Finance: chart of accounts, journals, receivables, payables and reporting
- CRM: leads, opportunities and customer activity
- People: employee operations, leave and payroll foundations
- Workflow: approvals, automation and process orchestration
- Analytics: operational metrics and cross-domain reporting

## Design principles

1. **Tenant isolation:** every tenant-owned record is scoped to a verified organization context; never trust a client-supplied tenant ID.
2. **Domain ownership:** modules own their rules and expose intentional service interfaces rather than reaching into each other's internals.
3. **Ledger over mutable totals:** stock and posted financial balances are derived from auditable events or entries.
4. **Transactional integrity:** related writes commit atomically; retryable operations should become idempotent.
5. **Auditability:** important business actions record actor, organization, target and relevant metadata.
6. **Replaceable infrastructure:** domain services depend on application interfaces, not directly on a specific identity provider, queue or cloud vendor.
7. **Progressive complexity:** ship a useful modular monolith before extracting services.
8. **Adaptive UX:** design responsive task flows for mobile and desktop, not just smaller desktop screens.

## Implementation sequence

1. Stabilize application foundation, tenant context and security.
2. Complete product catalogue and warehouse management.
3. Deliver inventory receiving, issuing, adjustment and stock reporting.
4. Add customers, suppliers, sales and procurement workflows.
5. Implement the double-entry finance engine and financial reporting.
6. Expand CRM, people, approvals, automation and analytics.

## Security

Secrets belong in environment variables or a managed secret store. Production requires HTTPS, secure sessions, database backups, least-privilege access, validated migrations and tested tenant-isolation controls.
