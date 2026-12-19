import "server-only";

import { getCurrentSession } from "@/lib/session";
import { selectActiveOrganization, UnauthorizedTenantContextError } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { createOrganization, type CreateOrganizationInput } from "@/modules/organizations/create-organization";

export async function listMyOrganizations() {
  const session = await getCurrentSession();
  if (!session) throw new UnauthorizedTenantContextError("Please sign in.");

  return prisma.membership.findMany({
    where: { userId: session.userId, status: "ACTIVE" },
    orderBy: { organization: { name: "asc" } },
    select: {
      organization: {
        select: { id: true, name: true, slug: true, currency: true, timezone: true },
      },
      joinedAt: true,
    },
  });
}

export async function createOrganizationForCurrentUser(
  input: Omit<CreateOrganizationInput, "ownerUserId">,
) {
  const session = await getCurrentSession();
  if (!session) throw new UnauthorizedTenantContextError("Please sign in.");

  const result = await createOrganization({ ...input, ownerUserId: session.userId });
  await selectActiveOrganization(result.organization.id);
  return result.organization;
}
