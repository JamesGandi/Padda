# Padda API

## Version 1

Padda's first API surface is rooted at `/api/v1`. Versioned routes are
implemented as Next.js route handlers and must use the same server-side
identity, tenant, and permission checks as the application UI.

### Workspace context

`GET /api/v1/workspace`

Returns the authenticated caller's active organization context.

**Authentication:** requires a valid Padda server session and exactly one
active membership in the selected organization. The active-organization cookie
is a selector only; it is never treated as authorization.

**Success (200):**

```json
{
  "data": {
    "organization": {
      "id": "org_id",
      "name": "Example organization",
      "slug": "example"
    },
    "membershipId": "membership_id",
    "permissions": ["inventory.read", "sales.read"]
  }
}
```

**Authentication or tenant context failure (401):**

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Please sign in."
  }
}
```

Unexpected failures return a generic `500 INTERNAL_ERROR`; implementation
details are not returned to clients. Responses are marked private and
non-cacheable because the data is specific to the authenticated caller.

## API implementation rules

- Never accept a user ID or organization ID from a request as proof of identity
  or tenant access.
- Resolve identity from the server-managed session.
- Revalidate active membership and permission for every tenant-owned operation.
- Scope every database read and write to the resolved tenant.
- Return only fields required by the API contract; do not expose session tokens,
  token hashes, invitation tokens, storage keys, or internal error details.
- Use explicit request validation and stable error codes for future write routes.
- Keep new endpoints under `/api/v1`; introduce a new version only for
  incompatible contract changes.

This is an initial API foundation, not yet a complete public/developer API:
API keys, OAuth/client registration, rate limiting, webhook delivery,
pagination conventions, and broader ERP resource endpoints remain future
Phase 1 work before the API platform can be considered complete.
