# ERPNext architecture study and Padda-owned engine strategy

**Status:** Strategic direction approved: Padda owns its ERP engine; ERPNext is a reference implementation, not a runtime dependency  
**Working branch:** `architecture/erpnext-assessment`  
**Scope:** Phase 1 — Padda Foundation + Enterprise ERP

## Executive decision

Padda will **study ERPNext's architecture, workflows and capabilities, then implement the required capabilities as Padda-owned software**. ERPNext is a reference implementation and learning source—not Padda's permanent ERP runtime, framework dependency, database dependency or product identity.

The default target is an independently maintained Padda modular monolith using Padda's existing TypeScript/Next.js, Prisma and PostgreSQL foundations unless a documented technical decision proves a better option. We will not import ERPNext/Frappe as a runtime, fork ERPNext, or copy its implementation code as the default strategy.

The work follows this sequence:

1. **Study:** inspect ERPNext's documented domain model, workflows, accounting and stock ledgers, controls, reports, extension points and operational lessons.
2. **Specify:** translate useful capabilities into Padda requirements, invariants, lifecycle diagrams and acceptance tests.
3. **Compare:** map each requirement against Padda's existing implementation and identify gaps, defects and unsafe shortcuts.
4. **Design:** define Padda-owned domain models, services, posting rules, APIs and tenant boundaries.
5. **Implement:** extend or rebuild only what is justified, preserving Padda's established foundations where they are sound.
6. **Verify:** test accounting balance, stock valuation, idempotency, auditability, tenant isolation, reversals, period controls and migration safety.
7. **Retire duplicates:** remove obsolete implementations only after replacement, data migration, reconciliation, rollback and acceptance criteria pass.

ERPNext may still be run in an isolated disposable environment for behavioural comparison or test-fixture generation. Such a pilot is optional research tooling; it is not a proposed production architecture.

**Non-negotiable:** Padda must be able to build, deploy, upgrade, operate and evolve its ERP engine without installing, importing, calling or depending on ERPNext/Frappe.

## What exists in Padda today

The current repository is a Next.js 15 / React 19 / TypeScript application using Prisma 6 and PostgreSQL. It is a modular monolith, not a monorepo or a microservices system.

Existing module boundaries include:

- Platform: identity, organizations, workspaces, preferences, notifications, documents and approvals.
- ERP: finance, inventory, procurement, sales, parties, people and dashboard.

The current Prisma model already contains meaningful foundations: organization-scoped records and composite relations, memberships and roles, sessions, inventory movements and valuation records, cost layers and allocations, chart of accounts, journal entries and lines, tax codes/rates, fiscal years and accounting periods, bank accounts and reconciliation, supplier/customer documents and payment records.

The current README and Phase 1 roadmap also identify important release gaps: no reviewed checked-in migration history, no committed dependency lockfile, incomplete production identity lifecycle/email delivery, and outstanding storage, notifications, monitoring, backup and security validation. CI runner provisioning is currently unreliable before workflow steps begin.

**Implication:** Padda is not an empty shell. A wholesale replacement would discard real work and require a controlled data/domain migration. But its current implementation is still early and not production-ready, so sunk cost alone is not a reason to keep every module.

## What ERPNext/Frappe brings

ERPNext's upstream repository describes a broad ERP covering accounting, warehouse management, CRM, sales, purchasing, HR, projects, support, assets, quality and manufacturing.

Frappe provides:
- metadata-driven DocTypes and ORM;
- generated REST APIs and whitelisted server methods;
- role and document permission machinery;
- reports, forms, list views and a built-in Desk;
- custom apps and hooks;
- multi-site tenancy, where each site has its own database.

These capabilities could substantially reduce the amount of core ERP infrastructure Padda must build and maintain.

## Compatibility and risks

### 1. Database and runtime change

Padda currently depends on PostgreSQL and Prisma. Frappe is a Python/JavaScript framework whose default database is MariaDB. The framework documentation describes PostgreSQL support as beta, even though newer bench/site configuration exposes PostgreSQL as an option. We must not treat that option as proof that every ERPNext accounting, stock, migration and report workflow is production-ready on PostgreSQL.

**Pilot target: the supported Version 16 line, not the moving `develop` branch.** Frappe's supported-version guidance lists Version 16 with planned support through the end of 2029. At pilot setup, record the exact ERPNext and Frappe release tags and commit SHAs, then pin them. Use the recommended MariaDB configuration for the first proof unless a PostgreSQL compatibility test passes every required workflow. Keep the pilot database entirely separate from Padda's current PostgreSQL database.

### 2. Identity and workspace boundary

Frappe has its own users, sessions and roles. Padda's individual identity and personal workspace must remain independent of an ERPNext organization/site.

The pilot must prove:
- a single Padda identity can access more than one organization;
- each organization resolves only to its authorized ERP site;
- membership suspension/revocation blocks access promptly;
- ERPNext roles and Padda permissions cannot drift into conflicting authority;
- user provisioning, deprovisioning, password/session handling and audit attribution work safely;
- no client-supplied site or organization identifier is trusted without server-side authorization.

### 3. Multi-tenancy and operational cost

Frappe's site-per-tenant model offers strong database separation, but it changes operations: site provisioning, upgrades, migrations, backups, restores, monitoring, background jobs and per-tenant configuration become platform responsibilities.

We must test both a small number of sites and a simulated larger tenant count. Shared application servers do not mean zero operational overhead.

### 4. User experience

ERPNext Desk is a capable standard interface, but Padda's adaptive experience is a product requirement. The pilot must determine what can be themed/configured and what requires a separate Padda frontend. Do not commit to a full custom frontend before validating workflows and API coverage.

### 5. Licensing and trademarks

Frappe Framework is MIT-licensed; ERPNext is GPL-3.0. The ERPNext name and logo are trademarks. A modified ERPNext distribution has GPL obligations that differ from a proprietary-only distribution strategy. SaaS operation and distribution of software copies are not identical legal scenarios.

Before copying, modifying or distributing ERPNext code, obtain a product-specific legal review of the intended hosting, customer delivery, on-premise distribution, source availability and licensing model. Keep upstream copyright/license notices. Do not use ERPNext branding as Padda branding.

## Options considered

| Option | Advantages | Main cost/risk | Assessment |
|---|---|---|---|
| Keep current Padda stack and continue building | Preserves PostgreSQL/TypeScript and platform foundations | We continue implementing and validating a large ERP domain ourselves | Viable fallback |
| Replace Padda ERP with ERPNext/Frappe | Reuses mature accounting, stock, sales, buying, reports and workflow foundations | GPL obligations, runtime/database migration, identity integration and site operations | Leading candidate, subject to pilot |
| Run ERPNext as a separate ERP service behind Padda | Preserves Padda control plane and allows incremental adoption | Distributed operations, API boundaries, identity mapping and cross-system workflows | Best pilot architecture |
| Rebuild on Frappe Framework without ERPNext code | MIT framework and native Frappe capabilities; Padda owns its ERP domain code | Recreates substantial ERP business logic; does not inherit ERPNext's accounting/inventory implementation | Alternative if GPL constraints are unacceptable |

## Pilot plan and acceptance gates

### Gate A — Reproducible environment
- Target the supported Version 16 line; do not build on `develop`.
- At setup time, record and pin exact ERPNext and Frappe tags plus commit SHAs.
- Use the official Frappe Docker deployment path or the documented supported installation method.
- Start with MariaDB; evaluate PostgreSQL only as a separate compatibility experiment.
- Install ERPNext and record required services, database engine, resource footprint and upgrade path.
- Do not put production data or credentials in the pilot.

### Gate B — Business workflow proof
Demonstrate one end-to-end workflow for each:
1. Chart of accounts, opening balances, journal posting, reversal and period close.
2. Purchase order, goods receipt, supplier bill and payable accounting.
3. Sales order, delivery, customer invoice, receipt allocation and receivables.
4. Stock receipt, issue, transfer, adjustment, valuation and stock-to-GL reconciliation.
5. Tax configuration, withholding treatment and reporting with jurisdiction-specific rates configured rather than hardcoded.
6. Audit history and approval workflow.

Compare results with Padda's current domain invariants and tests. A screen existing is not proof that the underlying accounting treatment is correct.

### Gate C — Padda platform integration
- Padda organization creates and maps a Frappe site.
- Padda identity can authenticate into the correct tenant without a second unmanaged identity.
- Cross-organization access is denied by default.
- Membership suspension and session revocation take effect.
- API credentials remain server-side and are rotated/revoked safely.
- Audit events can be correlated across the Padda control plane and ERP site.

### Gate D — Product and operations
- Padda-branded navigation and mobile experience are feasible.
- Site provisioning, upgrades, backup/restore and tenant offboarding are automated and tested.
- Data export and deletion are documented.
- Performance and resource use are measured at realistic tenant counts.
- Licensing review is complete.

### Gate E — Migration decision
Produce a domain-by-domain decision:
- **Keep:** Padda platform capabilities that remain authoritative.
- **Replace:** Padda ERP modules superseded by proven ERPNext capabilities.
- **Adapt:** Padda modules that need migration or custom integration.
- **Rebuild:** gaps neither product handles adequately.
- **Retire:** duplicate or unsafe implementations, only after data and dependency review.

No current Padda module or database is deleted as part of this assessment.

## Immediate next actions

1. Create an isolated ERPNext/Frappe pilot, pinned to a supported release, without modifying Padda's main branch.
2. Test MariaDB first unless the selected upstream release explicitly supports PostgreSQL for the required ERP modules at an acceptable maturity level.
3. Prove accounting and inventory end-to-end before testing cosmetic UI work.
4. Prototype Padda ID-to-Frappe tenant access and organization provisioning.
5. Return with measured results, licensing questions and a migration matrix before approving a rewrite.

## Upstream references

- ERPNext source: https://github.com/frappe/erpnext
- Frappe Framework source: https://github.com/frappe/frappe
- Frappe framework introduction: https://docs.frappe.io/framework/user/en/introduction
- Frappe REST API: https://docs.frappe.io/framework/user/en/api/rest
- Frappe custom apps: https://docs.frappe.io/framework/user/en/basics/apps
- Frappe multi-tenant sites: https://docs.frappe.io/framework/user/en/basics/sites
- Frappe license and trademark policy: https://docs.frappe.io/legal/others/license-and-trademark


## Pilot preparation completed

The isolated pilot preparation has now been added on the assessment branch:

- `docs/erpnext-pilot/README.md`: host requirements, official deployment-repository workflow, isolation rules, business acceptance matrix, identity integration tests and result record.
- `scripts/erpnext-pilot-preflight.sh`: read-only host check for Git plus Docker/Compose/Buildx or Podman.
- No ERPNext source has been copied into Padda.
- No existing Padda application code, schema, or production data has been changed.

The preflight script passed a Bash syntax check in the available execution environment. The current execution environment has no Docker or Podman binary, so the ERPNext site itself has **not** been provisioned or tested here. The actual pilot must run on a Docker/Podman-capable host using the official Frappe Docker files for a reviewed Version 16 release.
