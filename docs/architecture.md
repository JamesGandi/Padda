# Architecture

## Approach

NexusERP begins as a modular monolith. Each business domain owns its rules and interfaces, while the platform core provides identity, tenant context, permissions, audit events and shared infrastructure.

## Domain boundaries

- **Platform:** organizations, memberships, role assignments, access policies and configuration.
- **Finance:** accounts, fiscal periods, journals, receivables, payables and payment allocation.
- **Inventory:** catalog, units, locations, stock ledger and valuation.
- **Sales:** customers, quotes, sales orders, fulfilment and POS.
- **Procurement:** suppliers, purchase requests, purchase orders and goods receipt.
- **CRM:** leads, opportunities, activities and customer timeline.
- **People:** employee profiles, leave and payroll inputs.
- **Workflow:** approvals, notifications and durable business process orchestration.

## Critical invariants

1. Every tenant-owned record is scoped to an organization.
2. The server derives tenant context from authenticated membership; clients cannot choose arbitrary tenant IDs as authority.
3. Financial journals are balanced and posted entries are immutable; corrections use reversals.
4. Stock on hand is derived from an auditable movement ledger, not an editable number.
5. Permission checks happen on the server for every protected operation.
6. High-impact operations are transactional and idempotent where retries are possible.

## Implementation sequence

1. Web shell and design system (started).
2. Database schema for organizations and memberships.
3. Authentication and tenant-aware authorization.
4. Audit log and settings.
5. Product catalogue and inventory ledger.
6. Sales and procurement flows.
7. Finance posting engine and reporting.
8. CRM, people and workflow automation.

## Security

Secrets belong in environment variables or a managed secret store. Production must use HTTPS, secure session handling, database backups, least-privilege access and tested tenant-isolation controls.