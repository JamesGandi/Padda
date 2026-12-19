import "server-only";

import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getCurrentSession } from "@/lib/session";

export const ACTIVE_ORGANIZATION_COOKIE = "nexuserp_active_org";

export type TenantContext = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  userId: string;
  membershipId: string;
  permissions: ReadonlySet<string>;
};

export class UnauthorizedTenantContextError extends Error {
  constructor(message = "A verified tenant context is required.") {
    super(message);
    this.name = "UnauthorizedTenantContextError";
  }
}

/**
 * Resolve identity from a server-managed session, then verify ACTIVE
 * membership in the selected organization. The organization cookie is only
 * a selector; it never grants access on its own.
 */
export async function requireTenantContext(): Promise<TenantContext> {
  const session = await getCurrentSession();
  if (!session) throw new UnauthorizedTenantContextError("Please sign in.");

  const cookieStore = await cookies();
  const selectedOrganizationId = cookieStore.get(ACTIVE_ORGANIZATION_COOKIE)?.value;

  const memberships = await prisma.membership.findMany({
    where: {
      userId: session.userId,
      status: "ACTIVE",
      ...(selectedOrganizationId ? { organizationId: selectedOrganizationId } : {}),
    },
    include: {
      organization: { select: { id: true, name: true, slug: true } },
      roles: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
    take: selectedOrganizationId ? 1 : 2,
  });

  if (memberships.length !== 1) {
    throw new UnauthorizedTenantContextError(
      memberships.length > 1
        ? "Select an organization before continuing."
        : "You do not have an active membership in this organization.",
    );
  }

  const membership = memberships[0];
  const permissions = new Set(
    membership.roles.flatMap((membershipRole) =>
      membershipRole.role.permissions.map((grant) => grant.permission.key),
    ),
  );

  return {
    organizationId: membership.organization.id,
    organizationName: membership.organization.name,
    organizationSlug: membership.organization.slug,
    userId: session.userId,
    membershipId: membership.id,
    permissions,
  };
}

/** Set an active organization only after confirming the caller's membership. */
export async function selectActiveOrganization(organizationId: string): Promise<void> {
  const session = await getCurrentSession();
  if (!session) throw new UnauthorizedTenantContextError("Please sign in.");

  const membership = await prisma.membership.findFirst({
    where: { organizationId, userId: session.userId, status: "ACTIVE" },
    select: { organizationId: true },
  });
  if (!membership) throw new UnauthorizedTenantContextError();

  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_ORGANIZATION_COOKIE, membership.organizationId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}
