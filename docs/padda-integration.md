# Padda platform integration contract

## Purpose

Padda is the Universal Digital Operating System. NexusERP is the ERP application built to run within that ecosystem.

## Context expected from Padda

For each authenticated server request, the ERP integration adapter should resolve a trusted context containing:

- Stable Padda user ID
- Stable organization ID and, where applicable, workspace ID
- Active membership identifier or equivalent authorization subject
- Effective permissions or policy decisions for the requested ERP capabilities
- Session assurance and relevant actor metadata

The browser must not be authoritative for these values. A selected organization/workspace identifier may be sent as a selection hint, but Padda must verify access and return a trusted context.

## Ownership

| Capability | System of record |
|---|---|
| Universal user identity and login | Padda |
| Sessions and authentication | Padda |
| Organizations and memberships | Padda |
| Personal/organizational workspaces | Padda |
| Cross-application authorization | Padda |
| ERP products, stock, orders and journals | NexusERP |
| ERP operational workflows and reports | NexusERP |

## Adapter design

NexusERP domain services should depend on a narrow trusted context type, not on a particular identity-provider SDK. A Padda adapter will translate a verified Padda session and authorization result into the ERP domain context.

Until Padda publishes the canonical contracts, the existing local context is a development placeholder. Do not invent a production authentication protocol or silently create duplicate platform records.

## Migration implications

Before integrated production:
1. Map ERP organization references to canonical Padda organization IDs.
2. Map ERP actor references to canonical Padda user IDs.
3. Remove or retire duplicate local identity, organization and membership lifecycle ownership.
4. Preserve ERP-owned business data and audit history with explicit migration mapping.
5. Verify tenant isolation and authorization end-to-end.
