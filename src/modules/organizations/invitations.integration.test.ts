import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import { acceptOrganizationInvitation, createOrganizationInvitation, InvitationError } from "./invitations";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("organization invitation integration", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("accepts once for the matching verified email and assigns the invited role", async () => {
    const suffix = randomUUID();
    const [inviter, invitee] = await Promise.all([
      prisma.user.create({ data: { email: `inviter-${suffix}@example.invalid` } }),
      prisma.user.create({
        data: {
          email: `invitee-${suffix}@example.invalid`,
          emailVerifiedAt: new Date(),
        },
      }),
    ]);
    userIds.push(inviter.id, invitee.id);

    const organization = await prisma.organization.create({
      data: { name: "Invitation integration test", slug: `invite-${suffix}` },
    });
    organizationIds.push(organization.id);
    const role = await prisma.role.create({
      data: { organizationId: organization.id, name: "Staff" },
    });
    const ownerRole = await prisma.role.create({
      data: { organizationId: organization.id, name: "Owner", isSystem: true },
    });
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: inviter.id,
      membershipId: "inviter-membership",
      permissions: new Set([PERMISSIONS.membersManage]),
    };

    await expect(createOrganizationInvitation(tenant, { email: `owner-invite-${suffix}@example.invalid`, roleId: ownerRole.id })).rejects.toBeInstanceOf(InvitationError);

    const created = await createOrganizationInvitation(tenant, {
      email: invitee.email,
      roleId: role.id,
    });
    expect(created.token).toBeTruthy();
    expect(created.invitation.email).toBe(invitee.email);

    const accepted = await acceptOrganizationInvitation(invitee.id, created.token);
    expect(accepted.organizationId).toBe(organization.id);

    const membership = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: invitee.id } },
      include: { roles: true },
    });
    expect(membership?.status).toBe("ACTIVE");
    expect(membership?.roles.map((item) => item.roleId)).toEqual([role.id]);
    await expect(acceptOrganizationInvitation(invitee.id, created.token)).rejects.toBeInstanceOf(InvitationError);
  });

  it("rejects an invitation when the accepting account email is not verified", async () => {
    const suffix = randomUUID();
    const [inviter, invitee] = await Promise.all([
      prisma.user.create({ data: { email: `owner-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `pending-${suffix}@example.invalid` } }),
    ]);
    userIds.push(inviter.id, invitee.id);
    const organization = await prisma.organization.create({
      data: { name: "Unverified invitation test", slug: `unverified-${suffix}` },
    });
    organizationIds.push(organization.id);
    const role = await prisma.role.create({
      data: { organizationId: organization.id, name: "Staff" },
    });
    const tenant: TenantContext = {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: inviter.id,
      membershipId: "inviter-membership",
      permissions: new Set([PERMISSIONS.membersManage]),
    };
    const created = await createOrganizationInvitation(tenant, { email: invitee.email, roleId: role.id });
    await expect(acceptOrganizationInvitation(invitee.id, created.token)).rejects.toBeInstanceOf(InvitationError);
  });
  it("does not allow invitation acceptance to reactivate a suspended membership", async () => {
    const suffix = randomUUID();
    const [inviter, invitee] = await Promise.all([
      prisma.user.create({ data: { email: `suspender-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `suspended-${suffix}@example.invalid`, emailVerifiedAt: new Date() } }),
    ]);
    userIds.push(inviter.id, invitee.id);
    const organization = await prisma.organization.create({ data: { name: "Suspended invitation test", slug: `suspended-${suffix}` } });
    organizationIds.push(organization.id);
    const role = await prisma.role.create({ data: { organizationId: organization.id, name: "Staff" } });
    const membership = await prisma.membership.create({ data: { organizationId: organization.id, userId: invitee.id, status: "SUSPENDED" } });
    const tenant: TenantContext = { organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug, userId: inviter.id, membershipId: "inviter-membership", permissions: new Set([PERMISSIONS.membersManage]) };
    const invitation = await createOrganizationInvitation(tenant, { email: invitee.email, roleId: role.id });
    await expect(acceptOrganizationInvitation(invitee.id, invitation.token)).rejects.toThrow("membership is suspended");
    await expect(prisma.membership.findUnique({ where: { id: membership.id } })).resolves.toMatchObject({ status: "SUSPENDED" });
  });

});
