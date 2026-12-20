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

The repository contains an early ERP implementation with tenant-aware organization and permission scaffolding, inventory ledger and costing workflows, sales and procurement foundations, finance and accounting workflows, employee directory foundations, and PostgreSQL integration tests.

Important release gaps remain:
- Production-ready identity lifecycle and verified-email delivery are not complete.
- A reviewed, checked-in Prisma migration history does not yet exist. The current CI integration setup uses `prisma db push`; it does not validate production migration deployment.
- A committed dependency lockfile is not present, so dependency installation is not yet fully reproducible.
- CI runner execution is currently unreliable; recent jobs have failed before a runner was assigned. Passing tests and builds must not be assumed until a job actually executes.
- Secure production document storage, notification delivery, API credentials, monitoring, backups and broader end-to-end/security validation remain outstanding.

Padda is a development build and must not be used to hold production business data until these release gates are closed.

## Approved Phase 1 scope

See [Padda Phase 1 — Foundation + Enterprise ERP](docs/product/phase-1-scope.md) for the approved feature scope, architecture decisions, delivery sequence and current implementation status.

## Local development

See the [inventory costing architecture](docs/architecture/inventory-costing.md) and [database migration guide](docs/database/migrations.md), along with the architecture and security documents, for implementation details and current constraints.
