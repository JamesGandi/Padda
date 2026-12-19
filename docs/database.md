# Database foundation

NexusERP uses PostgreSQL and Prisma. The initial schema establishes organizations, users, memberships, tenant-scoped roles and permissions, products, warehouses, stock movements and audit events.

## Setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL`.
3. Run `npm run db:generate`.
4. Create the first local migration with `npm run db:migrate`.

## Tenant isolation

Tenant-owned records carry an `organizationId`. Inventory relations use compound foreign keys so a stock movement cannot point to a product or warehouse belonging to another organization.

Application queries must still scope every read and write to the verified tenant context. Database constraints are a second line of defence, not a replacement for authorization.

## Inventory ledger

Stock movements are append-only business events. Available quantity is calculated by summing receipts and transfer-ins, then subtracting issues and transfer-outs. Adjustments are represented as explicit in/out events. Do not directly edit a cached stock quantity as the source of truth.

## Before production

Add authentication and membership verification, database migration review, integration tests for cross-tenant access, transaction-safe stock posting, idempotency keys, backup/restore tests and audit retention policies.
