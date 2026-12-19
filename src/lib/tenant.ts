import "server-only";

import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getCurrentSession } from "@/lib/session";
import { PERMISSION_DEFINITIONS } from "@/lib/permissions";

function membershipsOwnerRoleIds(roles: Array<{ role: { id: string; name: string; isSystem: boolean }; roleId: string }>): string[] {\n  return roles.filter((item) => item.role.isSystem && item.role.name === "Owner").map((item) => item.roleId);\n}\n\nexport const ACTIVE_ORGANIZATION_COOKIE = "nexuserp_active_org";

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

  // Keep built-in Owner roles current as the permission catalogue evolves.
  const ownerRoleIds = membershipsOwnerRoleIds(membership.roles);
  const knownPermissionKeys = PERMISSION_DEFINITIONS.map((permission) => permission.key);
  const missingPermissions = PERMISSION_DEFINITIONS.filter((permission) => !permissions.has(permission.key));
  if (ownerRoleIds.length > 0 && missingPermissions.length > 0) {
    await prisma.permission.createMany({
      data: missingPermissions.map((permission) => ({ key: permission.key, description: permission.description })),
      skipDuplicates: true,
    });
    const permissionRows = await prisma.permission.findMany({
      where: { key: { in: knownPermissionKeys } },
      select: { id: true, key: true },
    });
    await prisma.rolePermission.createMany({
      data: ownerRoleIds.flatMap((roleId) => permissionRows.map((permission) => ({ roleId, permissionId: permission.id }))),
      skipDuplicates: true,
    });
    for (const permission of permissionRows) permissions.add(permission.key);
  }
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
