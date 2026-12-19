/**
 * Tenant context must come from a verified server-side session and active
 * organization membership. Never accept an organization ID from an
 * untrusted request body as proof of access.
 */
export type TenantContext = {
  organizationId: string;
  userId: string;
  membershipId: string;
  permissions: ReadonlySet<string>;
};

export class UnauthorizedTenantContextError extends Error {
  constructor() {
    super("A verified tenant context is required.");
    this.name = "UnauthorizedTenantContextError";
  }
}

/**
 * Authentication is intentionally not stubbed. Until the identity provider
 * is configured, protected operations should fail closed rather than use a
 * demo tenant or trust client-supplied organization identifiers.
 */
export async function requireTenantContext(): Promise<TenantContext> {
  throw new UnauthorizedTenantContextError();
}
