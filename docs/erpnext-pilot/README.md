# ERPNext 16 isolated pilot runbook

**Purpose:** Prove ERPNext/Frappe as a possible ERP runtime for Padda without changing Padda's existing application or data.

**Status:** Runbook prepared; environment not yet provisioned.  
**Pilot type:** Disposable local development environment only.  
**Production use:** Prohibited for this pilot.

## 1. Version and platform baseline

Use the Frappe/ERPNext Version 16 supported line, not `develop`. The official support table currently plans Version 16 support through the end of 2029.

At environment creation:
- Select a currently published, matching ERPNext v16 image and Frappe Docker release.
- Record exact image tag, image digest, Frappe Docker release tag and source commit.
- Do not use floating `latest`, `v16` or `version-16` tags for a reproducible test environment.
- Keep the selected versions together in the pilot record. A security update may require a new pinned pair and a fresh regression run.

The official Frappe installation requirements currently list MariaDB 11.8, Python 3.14 and Node.js 24 for the Version 16 development line. Use the official Docker deployment path to supply and coordinate these dependencies; do not try to install them piecemeal into the Padda Next.js application.

## 2. Host prerequisites

- Linux or macOS development host (or Linux VM).
- Git.
- Docker Engine with Buildx and Docker Compose v2, or a compatible Podman setup.
- Sufficient disk and memory for the ERPNext image, database, Redis services and build cache.
- A disposable local hostname/site name.
- No production secrets, customer data, real employee records or bank data.

The current ChatGPT execution environment does not expose Docker or Podman, so this pilot cannot be honestly reported as running from that environment. Run the commands below on a machine with Docker/Podman available.

## 3. Obtain the official deployment repository

Use Frappe's maintained Docker repository and its Version 16 deployment instructions:

```bash
git clone https://github.com/frappe/frappe_docker.git
cd frappe_docker
git fetch --tags
git tag --list 'v*+f16' --sort=-version:refname
```

Choose the latest reviewed Frappe Docker release explicitly marked for Frappe 16, then check it out by tag (do not deploy from `main`):

```bash
git checkout <reviewed-f16-release-tag>
git rev-parse HEAD
```

Record the selected release tag and commit SHA in the pilot results. Follow the deployment mode documented by that exact release. Do not mix Compose files from one release with container images or overrides from another.

Official deployment documentation:
- https://github.com/frappe/frappe_docker
- https://github.com/frappe/frappe_docker/blob/main/docs/02-setup/02-build-setup.md
- https://docs.frappe.io/framework/user/en/installation

## 4. Provision a disposable ERPNext site

Follow the official Frappe Docker production/development setup guide for the selected release. For this pilot:
- Use the official ERPNext image that matches the selected Frappe Docker release.
- Use MariaDB as the initial database.
- Keep all services on the private Compose network; expose only the local development web port.
- Use a unique local site name such as `padda-erp-pilot.localhost`.
- Generate unique local administrator and database passwords. Store them only in the local ignored environment file or secret manager.
- Never commit `.env`, site configuration, database credentials, API keys, or backups.
- Do not expose the site publicly or configure production DNS/TLS.
- Confirm the ERPNext app is installed on the site and record the installed app versions.

The Frappe Docker repository is the source of truth for the Compose files and site-creation commands. This runbook intentionally does not copy or maintain a second, hand-written Compose stack.

## 5. Baseline verification

Before evaluating Padda integration, capture:
- ERPNext version and Git commit.
- Frappe Framework version and Git commit.
- Frappe Docker release tag and commit.
- Container image tags and immutable digests.
- MariaDB version.
- Redis/Valkey version.
- Site creation and app installation output.
- Host CPU, RAM and disk allocation.
- Startup, first-login and restart behavior.
- Logs from web, backend, websocket, scheduler, workers, database and cache services.

Verify the site survives a controlled restart and that a disposable backup can be restored into a fresh test site. Do not treat a successful login as proof of operational readiness.

## 6. Business workflow test sequence

Use fictional data and a dedicated test company. Record screenshots, exported reports and relevant document identifiers. No workflow passes merely because its form exists.

| ID | Workflow | Required evidence |
|---|---|---|
| FIN-01 | Chart of accounts and company setup | Account tree, account types, company currency and fiscal year |
| FIN-02 | Opening balances | Balanced opening journal, traceable source and date validation |
| FIN-03 | Journal posting and reversal | Balanced GL, immutable audit trail and reversal linkage |
| FIN-04 | Period close | Closed-period posting rejection and controlled reopening |
| PUR-01 | Purchase order to receipt | PO approval state, stock receipt and quantity traceability |
| PUR-02 | Supplier bill and payment | Payable ledger, tax treatment, payment allocation and outstanding balance |
| SAL-01 | Sales order to delivery | Order status, stock reduction and delivery traceability |
| SAL-02 | Customer invoice and receipt | Receivable ledger, tax, receipt allocation and ageing |
| INV-01 | Stock valuation | Receipt, issue, transfer, adjustment and valuation reconciliation |
| INV-02 | Stock-to-GL | Inventory subledger value reconciles with the appropriate GL accounts |
| TAX-01 | Tax and withholding | Configurable jurisdictional rules, effective dates, liability and remittance evidence |
| CTRL-01 | Approval and audit | Approval permissions, change history and actor attribution |

For each test, record:
- Preconditions and test data.
- Exact user actions and document references.
- Expected accounting entries and stock quantities.
- Actual ERPNext GL/subledger output.
- Pass/fail and explanation.
- Any customization required.

Nigeria-specific tax rates and rules must not be hardcoded into the platform. Validate configurable rules and obtain current local tax review before production use.

## 7. Padda integration spike (after standalone workflows pass)

Do not connect the pilot to Padda's production database. Use a mock Padda control-plane service or a disposable local integration fixture.

Prove:
1. A Padda organization maps to exactly one pilot ERP site.
2. A Padda user is provisioned into the correct ERP site with a least-privilege role.
3. The same Padda identity can be associated with two test organizations without cross-tenant data access.
4. Membership suspension/revocation blocks subsequent access and invalidates or expires the ERP-side session as designed.
5. All ERPNext API credentials remain server-side; no API secret reaches browser JavaScript.
6. Requests cannot select another site by changing a client-supplied tenant identifier.
7. Audit events can be correlated to the Padda user and organization.
8. Provisioning and deprovisioning are idempotent and recover safely from partial failures.

Prefer an explicit server-to-server integration boundary. Do not assume that sharing email addresses or copying passwords constitutes single sign-on.

## 8. Decision gate

The pilot is successful only if:
- All critical accounting and inventory workflows pass with correct ledger/subledger results.
- Tenant isolation and access revocation pass adversarial tests.
- Backup and restore are demonstrated.
- The Padda integration does not weaken identity or authorization.
- Operational cost and deployment complexity are acceptable.
- Product-specific GPL-3.0 and trademark review is completed before any distribution decision.

At the end, update the adoption assessment with a module-by-module disposition: keep, replace, adapt, rebuild or retire. No existing Padda implementation is deleted before an approved migration plan includes data mapping, rollback, reconciliation and acceptance tests.

## 9. Pilot result record

Fill this section only after executing the pilot:

- Host and container runtime:
- Date:
- Frappe Docker release/tag and commit:
- ERPNext version/tag and commit:
- Frappe Framework version/tag and commit:
- Image digest:
- Database version:
- Site name:
- Resource allocation:
- Baseline startup/restart:
- Backup/restore:
- Workflow results:
- Padda integration results:
- Blockers:
- Recommendation:
