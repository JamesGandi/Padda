# Delivery roadmap

## Phase 1 — Platform core
- [x] Repository and web application shell
- [x] Initial domain architecture
- [x] Tenant-aware database schema
- [x] Inventory ledger data model
- [ ] Identity provider and secure sessions
- [ ] Organization onboarding and membership administration
- [ ] Server-side permission enforcement
- [ ] Audit event service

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

## Latest implementation update

The organization onboarding foundation now includes:
- Transactional organization creation for an already authenticated user.
- Automatic first active membership and system Owner role.
- A canonical baseline permission catalogue and server-side permission guard.
- Audit event creation during organization setup.
- Composite organization-scoped foreign keys for membership-to-role assignment.

Still outstanding before this can be used as a live onboarding flow:
- Identity-provider integration and verified session handling.
- Active-organization selection and membership-backed tenant context resolution.
- Invitation lifecycle and least-privilege role management.
- Prisma schema validation, migration generation, automated tests, and a production build.
