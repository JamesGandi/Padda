# NexusERP

NexusERP is the enterprise resource planning application being developed for the **Padda Universal Digital Operating System** vision. It is not intended to become a competing universal operating system or duplicate Padda's platform foundation.

Padda is the broader platform: universal identity, personal and organizational workspaces, memberships, permissions, shared services, adaptive experiences, AI, APIs and an extensible application ecosystem. ERP is the first major enterprise application/workflow family in that ecosystem.

This repository is the focused ERP codebase. Its business domains should be capable of running during standalone development while remaining integration-ready for Padda's shared platform services.

## Product principles

- **Padda is the platform; NexusERP is the ERP application.** Avoid building parallel platform primitives that would compete with Padda.
- **One connected business system:** finance, inventory, sales, purchasing, CRM, people and operations share coherent business records and workflows.
- **Platform-owned identity:** in an integrated deployment, authentication and universal user identity come from Padda.
- **Organization-aware:** ERP records are scoped to the organization/workspace context resolved by the host platform.
- **Auditability:** important business actions are traceable.
- **Mobile-first and adaptive:** workflows work across phone and desktop form factors.
- **Offline-aware:** selected workflows can later support safe offline operation.
- **Original implementation:** other ERP projects are architectural inspiration, not source-code to copy.

## Architecture direction

Start as a **modular monolith** with clear ERP domain boundaries. Do not split into microservices prematurely.

### Platform boundary

Padda should own the universal capabilities:
- User identity, authentication and sessions
- Personal and organizational workspaces
- Organization lifecycle and membership
- Cross-application roles, permissions and policy
- Global navigation, adaptive experience and application discovery
- Shared notifications, files, AI, integrations and platform APIs

NexusERP should own ERP capabilities:
- Product and service catalogue
- Inventory, warehouses and stock ledger
- Sales, quotations, orders and POS
- Procurement, suppliers and purchase orders
- Accounting, journals, receivables, payables and financial reports
- ERP-specific workflows, operational analytics and business rules

NexusERP may define local development adapters and ERP-specific permission names, but production integration must resolve identity, organization/workspace context and platform permissions through Padda contracts. Do not introduce a second production login, user directory, organization registry or universal workspace system here.

## Planned stack

- Web: Next.js, React, TypeScript
- Domain layer: TypeScript modules
- Database: PostgreSQL
- Data access: Prisma
- Authentication and platform context: Padda platform integration (provider/contract to be confirmed)
- Background work: durable workflow runner when required
- Deployment: cloud-portable

## ERP modules

1. Inventory: products, warehouses, stock movements and valuation
2. Sales: customers, quotations, orders, invoicing and POS
3. Procurement: suppliers, purchase orders and receiving
4. Finance: chart of accounts, journals, invoices, payments and reports
5. CRM: leads, opportunities and customer activity
6. People: employee operations and payroll foundations
7. ERP workflow: approvals and business process orchestration

## Development status

The repository contains a web shell, initial ERP data models, inventory ledger services, and early organization/permission scaffolding. The latter is currently a development bootstrap and must be adapted to Padda-owned identity and organization services before production integration.

No production-ready authentication, database migration, automated test suite or deployment has yet been verified.

## Local development

See the architecture, database and security documents for current setup and implementation boundaries.
