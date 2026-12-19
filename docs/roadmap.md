# Delivery roadmap

## Phase 0 — Engineering foundation
- [x] Repository and web application shell
- [x] Modular-monolith direction and ERP domain boundaries
- [x] Initial tenant-aware database schema
- [x] Inventory ledger data model and append service
- [x] Validate the current Prisma schema in CI
- [ ] Create and review deployable database migrations
- [x] Add automated unit-test foundation and initial inventory arithmetic coverage
- [ ] Add database-backed integration test foundation
- [x] Implement database-backed session primitives and tenant-context resolution
- [ ] Connect a verified authentication provider and complete account lifecycle
- [x] Establish permission checks and transactional audit events in core services
- [ ] Consolidate reusable audit and authorization middleware

## Phase 1 — Core business foundation
- [x] Organization creation service, owner membership and initial owner role
- [x] Organization setup screen and tenant-aware workspace landing page (requires verified sign-in)
- [x] Permission model and tenant membership checks
- [ ] Connect verified sign-in so onboarding can be used end to end
- [ ] Organization switching and multi-company workspace navigation
- [ ] User invitations, membership lifecycle and role administration UI
- [x] Organization currency and timezone setup
- [ ] Fiscal year, document numbering and broader company settings
- [ ] Shared master-data conventions and audit history UI
- [x] Responsive application shell foundation
- [ ] Dashboard with meaningful, permission-aware business metrics

## Phase 2 — Inventory
- [x] Product catalogue create, update, search, list and archive services
- [x] Product creation and catalogue listing UI
- [x] Product edit/archive UI
- [ ] Categories, units of measure and SKU/barcode support
- [x] Warehouse create, update, search, list and archive services
- [x] Warehouse creation and listing UI
- [x] Warehouse edit/archive UI
- [ ] Warehouse locations and bin-level storage
- [x] Permission-checked stock receipt, issue and adjustment ledger posting
- [x] Paired, atomic inter-warehouse transfer service (one transaction, two ledger entries, one audit event)
- [x] Stock-on-hand balance query and filtered movement history
- [x] Recent movement ledger view
- [x] Stock receipt, issue, adjustment and transfer entry screens (permission-gated, tenant-scoped server actions)
- [x] Physical stock-count reconciliation posts the variance as an audited ledger adjustment
- [x] Costing policy foundation with organization defaults and product overrides
- [x] Tenant-scoped costing policy service, audit events and inventory workspace controls
- [x] Pure FIFO and moving weighted-average calculation engines with unit tests
- [x] Prisma schema foundation for valuation entries, FIFO layers/allocations and moving-average pool state (migration and posting services pending)
- [ ] Transactional valuation posting, transfer valuation and inventory valuation reports
- [ ] Costing and adjustment approvals

## Phase 3 — Sales and procurement
- [ ] Customers and suppliers
- [ ] Quotations and sales orders
- [ ] Purchase requisitions and purchase orders
- [ ] Goods receiving and supplier bills
- [ ] Invoicing, payment status and POS foundations

## Phase 4 — Finance
- [ ] Chart of accounts and fiscal periods
- [ ] Double-entry journal engine
- [ ] Accounts receivable and payable
- [ ] Payment allocation and bank reconciliation
- [ ] Trial balance, income statement and balance sheet

## Phase 5 — Intelligence and expansion
- [ ] CRM pipeline and customer activity
- [ ] People operations and payroll foundations
- [ ] Configurable approvals and workflow automation
- [ ] Cross-module analytics and reporting
- [ ] AI-assisted search, summaries and operational insights
- [ ] Offline-capable selected workflows and integrations

## Delivery rule

Every phase must include tenant isolation, server-side authorization, auditability, automated tests and usable responsive workflows. Do not mark a capability complete merely because its database table or screen exists.
