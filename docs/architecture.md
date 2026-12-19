# Architecture

## Relationship to Padda

Padda is the Universal Digital Operating System and the host platform. NexusERP is its ERP application, not a separate universal OS.

The intended relationship is:

`Padda platform → shared identity / organizations / workspaces / permissions / services → NexusERP ERP domains`

The ERP repository is kept focused so its business capabilities can be developed and tested independently. Its platform-facing interfaces must remain replaceable by Padda adapters.

## Architecture approach

NexusERP begins as a modular monolith. Each ERP domain owns its rules and interfaces. Padda provides universal identity, organization/workspace context, memberships, platform permissions, shared navigation and cross-application services.

## Ownership boundaries

### Padda platform owns
- Universal user identity, authentication and sessions
- Personal and organizational workspaces
- Organization lifecycle and memberships
- Cross-application authorization and policy
- Application discovery, navigation and adaptive experience
- Shared AI, notifications, files, integrations and platform APIs

### NexusERP owns
- Product/service catalogue and inventory
- Warehouses, stock ledger and stock valuation
- Sales, quotations, orders, fulfilment and POS
- Suppliers, purchasing and goods receipt
- Accounting, journals, receivables, payables and financial reporting
- CRM and ERP-specific operational workflows
- ERP-specific reports and business rules

## Integration rules

1. Production identity must be supplied by Padda; do not create a parallel login or user directory here.
2. Production organization/workspace context must be resolved by Padda and verified server-side.
3. ERP services receive a trusted platform context through a server-side adapter; never trust client-supplied tenant IDs.
4. ERP permission checks must use Padda's authorization contract in integrated deployments. ERP permission keys may describe ERP capabilities but must not create a competing global policy engine.
5. The local Organization/User/Membership bootstrap schema is for development only until its ownership and mapping to Padda's canonical records are settled.
6. ERP business data remains in ERP-owned domain tables, keyed to stable platform organization/workspace identifiers.
7. Padda's shell should be able to launch ERP routes as an application/workspace without duplicating the ERP business domain.
8. Shared capabilities should be consumed through explicit contracts/adapters, not copied into this repository.

## Critical ERP invariants

1. Every tenant-owned ERP record is scoped to a trusted organization context.
2. Financial journals are balanced and posted entries are immutable; corrections use reversals.
3. Stock on hand is derived from an auditable movement ledger, not an editable number.
4. Permission checks happen on the server for every protected operation.
5. High-impact operations are transactional and idempotent where retries are possible.

## Implementation sequence

1. ERP shell and design system.
2. ERP domain schema and ledger foundations.
3. Padda platform-context adapter contract.
4. Product catalogue, warehouses and inventory workflows.
5. Sales and procurement flows.
6. Finance posting engine and reporting.
7. CRM, people and ERP workflows.
8. Integrated launch/navigation and shared services through Padda.

## Security

Secrets belong in environment variables or a managed secret store. Production must use HTTPS, secure platform sessions, database backups, least-privilege access and tested tenant-isolation controls.
