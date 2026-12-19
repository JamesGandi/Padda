import { prisma } from "@/lib/prisma";
import { PERMISSION_DEFINITIONS } from "@/lib/permissions";

export type CreateOrganizationInput = {
  name: string;
  slug: string;
  ownerUserId: string;
  currency?: string;
  timezone?: string;
};

export class OrganizationSlugUnavailableError extends Error {
  constructor() {
    super("That organization URL is already in use.");
    this.name = "OrganizationSlugUnavailableError";
  }
}

function normalizeSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Creates a tenant, its first active membership, and an owner role atomically.
 *
 * Security boundary: ownerUserId must come from a verified server-side
 * identity/session. Never pass a user ID supplied by a browser form directly.
 */
export async function createOrganization(input: CreateOrganizationInput) {
  const name = input.name.trim();
  const slug = normalizeSlug(input.slug);

  if (name.length < 2 || name.length > 120) {
    throw new Error("Organization name must be between 2 and 120 characters.");
  }
  if (!slug || slug.length < 2) {
    throw new Error("Choose an organization URL with at least 2 letters or numbers.");
  }
  if (!input.ownerUserId.trim()) {
    throw new Error("A verified owner account is required.");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name,
          slug,
          currency: (input.currency ?? "NGN").toUpperCase(),
          timezone: input.timezone ?? "Africa/Lagos",
        },
      });

      await tx.permission.createMany({
        data: PERMISSION_DEFINITIONS.map((permission) => ({
          key: permission.key,
          description: permission.description,
        })),
        skipDuplicates: true,
      });

      const permissions = await tx.permission.findMany({
        where: { key: { in: PERMISSION_DEFINITIONS.map((permission) => permission.key) } },
        select: { id: true },
      });

      const ownerRole = await tx.role.create({
        data: {
          organizationId: organization.id,
          name: "Owner",
          description: "Full access to this organization.",
          isSystem: true,
        },
      });

      const membership = await tx.membership.create({
        data: {
          organizationId: organization.id,
          userId: input.ownerUserId,
          status: "ACTIVE",
          joinedAt: new Date(),
        },
      });

      await tx.membershipRole.create({
        data: {
          organizationId: organization.id,
          membershipId: membership.id,
          roleId: ownerRole.id,
        },
      });

      await tx.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId: ownerRole.id,
          permissionId: permission.id,
        })),
      });

      await tx.auditEvent.create({
        data: {
          organizationId: organization.id,
          actorUserId: input.ownerUserId,
          action: "organization.created",
          entityType: "Organization",
          entityId: organization.id,
          metadata: { slug, ownerMembershipId: membership.id },
        },
      });

      return { organization, membership, ownerRole };
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new OrganizationSlugUnavailableError();
    }
    throw error;
  }
}
