# Padda-owned ERP engine strategy

**Status:** Approved direction  
**Scope:** Phase 1 — Padda Foundation + Enterprise ERP  
**Reference system:** ERPNext (study only; not a runtime dependency)

## 1. Architectural decision

Padda will own its ERP engine. ERPNext is used to learn from mature ERP domain behaviour, workflows, controls and operational patterns. Padda will independently specify, implement, test and maintain the capabilities it needs.

Padda must not require ERPNext or Frappe to build, run, deploy, upgrade or operate its product. No ERPNext/Frappe runtime, source fork, package dependency, database dependency or API dependency is part of the target architecture.

The default implementation remains Padda's existing TypeScript/Next.js, Prisma and PostgreSQL modular monolith. This is a starting decision, not a prohibition on changing technology when measured evidence justifies it.

## 2. What we study in ERPNext

Study the concepts and observable behaviour, not copy implementation code:

- Domain boundaries and document lifecycles.
- Master data and transaction relationships.
- Draft, submit, cancel, amend and reversal semantics.
- General Ledger, payment allocation ledger and stock ledger separation.
- Double-entry posting rules and source-document traceability.
- Inventory valuation, backdated transactions and reposting.
- Tax templates, withholding, payment deductions and remittance.
- Procurement, receiving, supplier bills and payments.
- Sales, delivery, invoices, receipts and receivables.
- Approval, permissions, audit history and period controls.
- Reports, reconciliation, backup, restore and operational scaling.

ERPNext's public documentation describes DocTypes as metadata-backed models and controllers, and its accounting design separates source documents, GL entries, payment allocation entries and stock ledger entries. These are useful architectural patterns to evaluate—not a mandate to reproduce ERPNext's schema or framework. See the upstream references below.

## 3. Padda target architecture

### Platform/control plane — Padda-owned

- Padda ID, authentication and sessions.
- Personal and organizational workspaces.
- Organizations, memberships, invitations and role/permission policy.
- Tenant context and server-side authorization.
- Adaptive, Classic and Custom experience preferences.
- Audit, notifications, files, API credentials and integration boundaries.

### ERP domain — Padda-owned

- Parties: customers, suppliers and contacts.
- Catalog: products, services, units and pricing.
- Sales and receivables.
- Procurement and payables.
- Inventory, warehouses, movements and valuation.
- Accounting: chart of accounts, journals, general ledger and periods.
- Payments, allocations, bank imports and reconciliation.
- Taxes and withholding configuration.
- Expenses, approvals, employees and financial reports.

### Technical boundary

Keep the codebase modular, with explicit domain services and module ownership. Business rules must not live only in UI components or route handlers. Cross-module operations should use explicit service contracts and transactional boundaries. Persisted financial and inventory facts must be traceable to source documents and tenant scope.

The target is a modular monolith—not premature microservices. Modules may be extracted later only when scale, isolation or independent deployment needs justify it.

## 4. Ledger principles to validate and implement

- The General Ledger is the authoritative accounting record for posted financial effects.
- Every posting batch balances: total debits equal total credits in the accounting currency.
- Operational documents generate ledger effects through explicit, tested posting rules.
- Posted ledger history is not silently edited or deleted; corrections use reversals and replacement/amended documents.
- Receivable/payable allocations must be traceable independently from cash movement.
- Stock quantity/value history must be traceable independently and reconcile to the relevant GL control accounts.
- Backdated inventory changes require a deterministic valuation/reposting strategy.
- Opening balances, adjustments, tax and withholding require configured accounts and explicit approvals; never invent account mappings or jurisdictional rates.
- Posting must be idempotent and concurrency-safe.
- Period locks, authorization and audit attribution are enforced server-side.
- Reports derive from authoritative records and are reconciled against control totals.

These are design requirements to test against Padda's current implementation, not claims that every requirement is already complete.

## 5. Study-to-build workflow

For each ERPNext capability:

1. Record the business problem and the user workflow.
2. Read the relevant official documentation and inspect the public behaviour.
3. Record source documents, state transitions, accounting/inventory effects and exception cases.
4. Write Padda-specific requirements and acceptance tests.
5. Inspect Padda's existing implementation before changing it.
6. Classify the current implementation: keep, fix, extend, rebuild or retire.
7. Implement the smallest safe Padda-owned change.
8. Run unit, integration, tenant-isolation and regression tests.
9. Record evidence, known limitations and migration impact.

Do not copy ERPNext source files or assume its database schema is the correct schema for Padda. Public documentation and observable workflows can inform independently designed implementations. Any proposed source-code reuse requires a separate license review first.

## 6. Work order

Prioritize correctness and foundations before adding more screens:

1. Review Padda's accounting posting engine, ledger invariants, idempotency, reversals and period controls.
2. Complete and verify withholding, tax configuration, payable settlement and remittance lifecycle.
3. Verify inventory valuation, stock-to-GL reconciliation, opening stock and adjustment-account configuration.
4. Complete purchasing and sales lifecycle links from order through receipt/delivery, invoice and payment.
5. Verify bank reconciliation, outstanding items and timing differences.
6. Strengthen audit, permissions, tenant isolation, migrations, backup/restore and CI.
7. Only then close remaining reporting and UX gaps.

Existing working Padda modules are not discarded merely because ERPNext has a similar feature. Rebuild only when a documented gap, defect or architectural constraint justifies it.

## 7. Optional ERPNext comparison environment

An isolated ERPNext v16 environment may be used as a disposable research reference when a workflow is difficult to understand from documentation alone. It must:
- contain fictional test data only;
- never share production credentials or databases;
- be version-pinned and reproducible;
- never become a runtime dependency or production integration;
- produce Padda-owned requirements and tests as the durable output.

The existing pilot runbook is retained for this optional comparison exercise. Its existence does not reverse the architecture decision.

## 8. Definition of independence

Padda meets the independence objective when:
- no ERPNext/Frappe services, packages, source code or APIs are required at runtime;
- all required ERP domain logic is implemented and tested within Padda;
- Padda owns its schema, migrations, posting rules, reports and APIs;
- Padda can provision a tenant, process its ERP workflows, back up, restore and upgrade without ERPNext;
- test fixtures and acceptance criteria do not require a live ERPNext instance.

## 9. Reference material

- [ERPNext source and module map](https://github.com/frappe/erpnext)
- [Frappe Framework source](https://github.com/frappe/frappe)
- [DocTypes and metadata model](https://docs.frappe.io/framework/user/en/basics/doctypes)
- [Frappe controllers](https://docs.frappe.io/framework/user/en/basics/doctypes/controllers)
- [ERPNext accounting introduction](https://docs.frappe.io/erpnext/accounting-introduction)
- [General Ledger](https://docs.frappe.io/erpnext/general-ledger)
- [Accounting entries](https://docs.frappe.io/erpnext/accounting-entries)
- [ERPNext accounts module design notes](https://github.com/frappe/erpnext/blob/develop/erpnext/accounts/README.md)
