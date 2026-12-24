# Database migration and deployment policy

## Current repository state

The Prisma schema is the current data model, but this repository does not yet contain a checked-in `prisma/migrations/` history. CI currently uses `prisma db push` only to prepare a disposable PostgreSQL database for integration tests. That is not a production migration strategy.

Do not deploy this schema to a production database with `prisma db push`. Do not treat a generated schema-diff artifact as an approved migration.

## Commands

- `npm run db:migrate`: developer workflow using `prisma migrate dev`; use only against a local development database.
- `npm run db:migrate:status`: inspect whether the configured database has pending or divergent migrations.
- `npm run db:migrate:deploy`: apply already-reviewed, checked-in migrations in a deployment environment. This command does not create migrations.

## Required migration introduction process

1. Generate a draft SQL diff from the exact reviewed Prisma schema and a clean baseline. Keep the generated SQL as a review artifact until it has been inspected.
2. Review every table, enum, index, unique constraint, foreign key, default, and destructive statement. Confirm the SQL corresponds to the intended schema revision.
3. Add the approved SQL under a timestamped directory in `prisma/migrations/` and commit `prisma/migration_lock.toml` with provider `postgresql`.
4. Validate the migration against an empty PostgreSQL database using `prisma migrate deploy`, then run integration tests against that migrated database. Keep the existing `db push` integration path only if it serves a separate purpose; production must use migrations.
5. For an existing database that already has the schema, first take and verify a backup, compare its actual schema with the baseline, and rehearse the cutover on a restored copy. Only after exact equivalence is established should an operator baseline the existing database with `prisma migrate resolve --applied <migration_name>`. Never run this command blindly against production.
6. Record the migration name, reviewed schema revision, backup/restore evidence, and cutover outcome. Apply subsequent migrations with `npm run db:migrate:deploy`.

## Safety requirements

- Never edit a migration that has been applied in a shared environment; add a forward migration instead.
- Never use `migrate dev` or `db push` as a production deployment command.
- Back up before schema changes and verify that restore works, not merely that a backup file exists.
- Rehearse changes against a restored copy of production data before applying them.
- Review lock duration, table rewrites, nullable-to-required transitions, data backfills, and rollback/recovery plans for each migration.
- A migration being syntactically valid does not prove existing data satisfies its constraints.
- Do not claim production migration readiness until the initial baseline, clean-database deployment, existing-database baseline procedure, and restore rehearsal have all been verified.

## Current launch gate

The initial baseline is not yet checked in. Production migration readiness therefore remains **blocked**. The next implementation step is to review the generated baseline SQL and commit it as the first migration only after schema and existing-data compatibility review.
