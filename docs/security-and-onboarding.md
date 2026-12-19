# Security and organization onboarding

## Identity and sessions

NexusERP now has a database-backed session foundation in `src/lib/session.ts`:

- Session secrets are generated with a cryptographically secure random generator.
- Only a SHA-256 hash of the opaque token is stored in PostgreSQL.
- The browser cookie is HTTP-only, same-site and secure in production.
- Sessions expire after 30 days and can be revoked server-side.
- Session issuance accepts only a user ID supplied by a trusted authentication layer.

**Important:** This is the session infrastructure, not a complete sign-in system. Password verification, account registration, email verification, password reset, rate limiting and abuse controls still need a supported authentication provider or a separately reviewed identity implementation. Do not expose `issueSession` to a public request that accepts a user ID.

## Tenant resolution

`requireTenantContext` now:

1. Reads the opaque server-managed session cookie.
2. Resolves the session and rejects expired or revoked sessions.
3. Reads the active organization selector, if present.
4. Verifies that the session user has an ACTIVE membership in that organization.
5. Loads effective permissions through membership-role-role-permission joins.

The active organization cookie is HTTP-only and is only a selector. It is never treated as proof of access. If the user belongs to multiple organizations and has not selected one, tenant resolution fails closed.

## Organization onboarding

Use `listMyOrganizations` and `createOrganizationForCurrentUser` from `src/modules/organizations/current-user.ts` for workflows tied to the current verified session. The latter derives the owner user ID from the session; it does not accept one from the browser.

The underlying `createOrganization` service remains a lower-level operation. Its `ownerUserId` must always come from a verified server-side identity.

Organization creation atomically creates the organization, active owner membership, system Owner role, baseline permissions, role grants and an audit event.

## Tenant isolation and permissions

- Tenant-owned reads and writes must include the organization ID from a verified server-side `TenantContext`.
- `MembershipRole` uses composite foreign keys to Membership and Role. The database rejects assigning a role from one organization to a membership in another.
- Product and warehouse references in stock movements are tenant-scoped composite foreign keys.
- Use `assertPermission` in server-side actions and services; hiding a UI control is not authorization.

## Remaining security work

1. Integrate and configure a supported authentication provider for sign-in, registration, email verification and recovery.
2. Add an authenticated organization selector and onboarding UI.
3. Add invitation acceptance with expiring, single-use tokens.
4. Add rate limiting, security headers, origin/CSRF protections where applicable, and security tests.
5. Review session rotation, cleanup and suspicious-session controls.
6. Validate migrations and end-to-end flows against a real PostgreSQL instance before deployment.
