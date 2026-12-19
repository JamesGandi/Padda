# Security and organization onboarding

## Organization creation

`createOrganization` creates the organization, active owner membership, system Owner role, baseline permissions, role grants, and an audit event in one database transaction. A failure rolls the entire operation back.

The service accepts an existing `ownerUserId`. The caller must obtain that identifier from a verified server-side authentication session. A browser-submitted user ID, email address, or organization ID is not proof of identity or tenant access.

## Tenant isolation

- Tenant-owned reads and writes must include the organization ID from a verified `TenantContext`.
- `MembershipRole` now stores `organizationId` and uses composite foreign keys to both Membership and Role. The database therefore rejects assigning a role from one organization to a membership in another.
- Product and warehouse references in stock movements are also tenant-scoped composite foreign keys.
- The application must continue to fail closed until an authentication provider and session-to-membership resolver are implemented.

## Permissions

The canonical permission catalogue lives in `src/lib/permissions.ts`. New permissions should be added there before being granted to roles. Use `assertPermission` in server-side actions and services; hiding a UI control is not authorization.

The initial Owner role receives all permissions in the catalogue. This is a bootstrap role, not a substitute for defining least-privilege operational roles (such as inventory clerk, sales representative, and finance officer).

## Remaining security work

1. Integrate a supported identity provider and verify email/account identity.
2. Resolve the active organization from a server-controlled session selection and verify ACTIVE membership on every request.
3. Load permissions through membership-role-role-permission joins for the selected organization.
4. Add invitation acceptance with expiring, single-use tokens.
5. Add rate limiting, CSRF/origin protections where applicable, and security tests.
6. Validate schema and migrations against a real PostgreSQL instance before deployment.
