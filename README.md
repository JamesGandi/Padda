# NexusERP

A modular, multi-tenant business operating platform combining ERP, CRM, accounting, inventory, procurement, sales and point-of-sale capabilities.

## Product principles

- **One platform, modular domains:** finance, inventory, sales, purchasing, CRM, people and operations share a coherent core.
- **Tenant isolation by design:** every business belongs to an organization; authorization and data access are scoped accordingly.
- **Auditability:** important business actions are traceable.
- **Mobile-first:** workflows must work well on phones as well as desktop.
- **Offline-aware:** design interfaces and APIs so selected workflows can later support safe offline operation.
- **Original implementation:** this project uses other ERP projects as architectural inspiration, not copied source code.

## Architecture direction

Start as a **modular monolith** to keep development and deployment straightforward while maintaining clear domain boundaries. Extract services only when scale or operational needs justify it.

Planned stack:
- Web: Next.js, React, TypeScript
- API/domain layer: TypeScript with explicit domain modules
- Database: PostgreSQL
- Data access: Prisma
- Authentication: established OIDC-compatible provider, selected before production
- Background work: durable job/workflow runner when required
- Deployment: Docker-first, cloud-portable

## Initial modules

1. Platform core: organizations, memberships, roles, permissions, settings
2. Finance: chart of accounts, journals, invoices, payments and reports
3. Inventory: products, warehouses, stock movements and valuation
4. Sales: customers, quotations, orders, invoicing and POS
5. Procurement: suppliers, purchase orders and receiving
6. CRM: leads, opportunities and customer activity
7. People: employees, leave and payroll foundations
8. Workflow: approvals, notifications and audit events

## Development status

The repository currently contains the product and architecture foundation. The first implementation milestone is the platform core and a usable web shell. Financial posting, inventory valuation, payroll and other high-impact workflows will require explicit domain rules and automated tests before production use.

## Local development

The application scaffold and setup instructions will be added in the next implementation commits.