# Padda

Padda is an ambitious, standalone enterprise resource planning system. It brings the core operations of a business into one coherent, extensible workspace: finance, sales, inventory, procurement, customer relationships, people and operational workflows.

The immediate goal is to build an excellent ERP product. Its architecture should also be modular and adaptable enough to support a broader platform evolution later, without making that future platform a dependency today.

## Product direction

Padda should go beyond a collection of disconnected CRUD screens:

- **Unified business model:** shared customers, products, suppliers, orders, stock and financial records across modules.
- **Workflow-first operations:** connected processes, approvals, traceability and clear hand-offs between teams.
- **Configurable by design:** support different business types and operating models without forking the codebase.
- **Intelligent assistance:** build clean, permission-aware data and service boundaries that can support AI assistance, automation and natural-language analytics later.
- **Adaptive experience:** usable on phones, tablets and desktop, with interfaces shaped around the task.
- **Reliable by default:** auditable records, tenant isolation, transactional operations and explicit business invariants.
- **Progressive offline capability:** identify workflows that can safely tolerate offline capture and later synchronization.

## Architecture direction

Start as a **modular monolith** with clear domain boundaries. Avoid premature microservices. Keep platform-level concerns such as identity, organizations, workspaces and permissions behind replaceable application services so the product can evolve without rewriting ERP domains.

## Core ERP domains

1. Inventory: products, warehouses, stock movements and valuation
2. Sales: customers, quotations, orders, invoicing and POS
3. Procurement: suppliers, purchase orders and receiving
4. Finance: chart of accounts, journals, invoices, payments and reports
5. CRM: leads, opportunities and customer activity
6. People: employees, leave and payroll foundations
7. Workflow: approvals, automation and business process orchestration
8. Analytics: operational dashboards and cross-module reporting

## Planned stack

- Web: Next.js, React, TypeScript
- Domain layer: TypeScript modules
- Database: PostgreSQL
- Data access: Prisma
- Background work: durable workflow runner when required
- Deployment: cloud-portable

## Development status

The repository contains a web shell, tenant-aware organization and permission scaffolding, inventory ledger services, costing policy controls, FIFO / moving weighted-average valuation workflows, an opening-stock workflow and a tenant-scoped inventory valuation report. Receipt, issue, manual adjustment, inter-warehouse transfer and physical-count reconciliation paths post stock and valuation atomically. PostgreSQL-backed integration tests exercise both costing methods, transfers, issues and valuation report totals in CI. Personal experience preferences (Adaptive, Classic and Custom) are now persisted independently of organization membership. Verified Padda ID authentication, complete workspace and invitation lifecycle, reviewed deployable migrations, broader tenant-isolation and concurrency coverage, the People employee directory is implemented with tenant-scoped records, dedicated permissions and audited employment status changes; deeper HR workflows, remaining ERP modules and production hardening are still outstanding. Treat the current application as an early development build, not production software.

## Approved Phase 1 scope\n\nSee [Padda Phase 1 — Foundation + Enterprise ERP](docs/product/phase-1-scope.md) for the approved feature scope, architecture decisions, delivery sequence and current implementation status.\n\n## Local development

See the [inventory costing architecture](docs/architecture/inventory-costing.md) and [database migration guide](docs/database/migrations.md), along with the architecture and security documents, for implementation details and current constraints.
