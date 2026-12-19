# Delivery roadmap

## Phase 0 — Padda integration alignment
- [x] Establish NexusERP as the focused ERP application repository
- [x] Document Padda as the host Universal Digital Operating System
- [ ] Agree canonical Padda identity, organization, workspace and authorization contracts
- [ ] Implement a server-side Padda context adapter
- [ ] Replace development-only platform bootstrap with Padda-backed context for integrated deployments

## Phase 1 — ERP foundation
- [x] Repository and web application shell
- [x] ERP domain architecture
- [x] Initial tenant-aware database schema
- [x] Inventory ledger data model and append service
- [ ] Validate schema and create reviewed migrations
- [ ] Add automated unit/integration tests
- [ ] Complete ERP audit service using trusted platform actor context

## Phase 2 — Inventory
- [ ] Product catalogue CRUD
- [ ] Warehouse management
- [ ] Receipt and issue workflows
- [ ] Stock-on-hand reporting
- [ ] Reconciliation and adjustment approvals

## Phase 3 — Sales and procurement
- [ ] Customers and suppliers
- [ ] Quotations and sales orders
- [ ] Purchase orders and goods receiving
- [ ] POS workflow

## Phase 4 — Finance
- [ ] Chart of accounts
- [ ] Double-entry journal engine
- [ ] Receivables and payables
- [ ] Payment allocation and financial reports

## Phase 5 — Expansion
- [ ] CRM pipeline
- [ ] People operations
- [ ] Approval workflow engine
- [ ] Offline-capable selected workflows
- [ ] Integrations and automation

## Current implementation notes

The current organization onboarding service, local User/Organization/Membership tables and baseline permission catalogue are development scaffolding only. They are not the final Padda platform implementation. Do not expose them as a second production identity or organization system.

Production integration requires Padda's canonical platform contracts, secure server-side context resolution, tenant-isolation tests, validated Prisma migrations and a successful production build.
