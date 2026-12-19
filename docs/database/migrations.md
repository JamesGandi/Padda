# Database migrations

## Current status

Padda's Prisma schema is the source of truth, but the repository does not yet contain a checked-in migration history. Do not deploy the application against a production database until the initial migration has been reviewed, committed and applied to a clean PostgreSQL database.

## Generate the initial baseline

With the project dependencies installed and the current schema checked out, run:

```bash
npm run db:migration-draft > /tmp/padda-baseline.sql
```

This uses Prisma's schema-diff engine to generate SQL from an empty database to the current Prisma data model. The command is a review artifact only: it does not connect to or modify a database.

Before adopting the SQL as the first migration:

1. Review every table, enum, index, unique constraint and foreign key against `prisma/schema.prisma`.
2. Apply it to a disposable, clean PostgreSQL database.
3. Run Prisma Client generation and the application test/type-check/build suite.
4. Verify tenant-scoped composite foreign keys and decimal precision in PostgreSQL itself.
5. Commit the reviewed SQL under `prisma/migrations/<timestamp>_initial_schema/migration.sql`.
6. Mark the migration baseline as applied only for an existing database whose schema has been independently verified to match it. Never use a baseline command to conceal schema drift.

## Environment safety

- `DATABASE_URL` must point to a disposable development database for local migration experiments.
- Never point `prisma migrate dev` at production.
- Production deployment should use `prisma migrate deploy` after migrations have been reviewed and tested.
- Keep credentials out of Git and use deployment secrets.
- A generated SQL file is not proof that a database migration has been successfully applied.

## Next database milestone

After the baseline exists, add a PostgreSQL-backed integration test suite using a dedicated test database. It must cover tenant isolation, foreign-key constraints, valuation posting atomicity, FIFO allocation persistence, weighted-average balance updates, transfers and concurrent posting conflicts. Unit tests alone do not prove these database invariants.
