# Security and organization onboarding

## Organization creation

The current `createOrganization` service creates an organization, active owner membership, system Owner role, baseline permissions, role grants and an audit event in one database transaction. The caller must supply an owner identifier obtained from a verified server-side identity session. A browser-submitted user ID or email address is not proof of identity.

## Tenant isolation

- Tenant-owned reads and writes must include the organization ID from a verified server-side `TenantContext`.
- `MembershipRole` stores `organizationId` and uses composite foreign keys to Membership and Role. The database therefore rejects assigning a role from one organization to a membership in another.
- Product and warehouse references in stock movements are tenant-scoped composite foreign keys.
- The application must fail closed until authentication and session-to-membership resolution are implemented.

## Permissions

The permission catalogue lives in `src/lib/permissions.ts`. Add new permission keys there before granting them to roles. Use `assertPermission` in server-side actions and services; hiding a UI control is not authorization.

The initial Owner role receives all permissions in the catalogue. This is a bootstrap role, not a substitute for least-privilege operational roles such as inventory clerk, sales representative and finance officer.

## Remaining security work

1. Implement and configure a supported authentication provider.
2. Resolve the active organization from a server-controlled session selection and verify ACTIVE membership on every request.
3. Load effective permissions through membership-role-role-permission joins for the selected organization.
4. Add invitation acceptance with expiring, single-use tokens.
5. Add rate limiting, CSRF/origin protections where applicable, and security tests.
6. Validate schema and migrations against a real PostgreSQL instance before deployment.
