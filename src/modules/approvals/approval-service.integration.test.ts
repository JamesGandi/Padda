import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";
import {
  createApprovalWorkflow,
  decideApprovalRequest,
  listApprovalWorkflows,
  listMyPendingApprovals,
  submitApprovalRequest,
} from "./approval-service";

const organizationIds: string[] = [];
const userIds: string[] = [];

describe("reusable approval workflow engine", () => {
  afterAll(async () => {
    for (const id of organizationIds) await prisma.organization.delete({ where: { id } }).catch(() => undefined);
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("runs sequential tenant-scoped approval steps with separation of duties", async () => {
    const suffix = randomUUID();
    const [requester, approverOne, approverTwo, outsider] = await Promise.all([
      prisma.user.create({ data: { email: `approval-requester-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `approval-one-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `approval-two-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `approval-outsider-${suffix}@example.invalid` } }),
    ]);
    userIds.push(requester.id, approverOne.id, approverTwo.id, outsider.id);
    const organization = await prisma.organization.create({ data: { name: "Approval tenant", slug: `approval-${suffix}` } });
    const otherOrganization = await prisma.organization.create({ data: { name: "Other approval tenant", slug: `approval-other-${suffix}` } });
    organizationIds.push(organization.id, otherOrganization.id);

    const [requesterMembership, firstMembership, secondMembership, outsiderMembership] = await Promise.all([
      prisma.membership.create({ data: { organizationId: organization.id, userId: requester.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: approverOne.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: approverTwo.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: outsider.id, status: "ACTIVE", joinedAt: new Date() } }),
    ]);
    const requesterTenant: TenantContext = {
      organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug,
      userId: requester.id, membershipId: requesterMembership.id,
      permissions: new Set([PERMISSIONS.approvalsManage, PERMISSIONS.approvalsSubmit, PERMISSIONS.approvalsRead]),
    };
    const firstTenant: TenantContext = {
      ...requesterTenant, userId: approverOne.id, membershipId: firstMembership.id,
      permissions: new Set([PERMISSIONS.approvalsDecide]),
    };
    const secondTenant: TenantContext = {
      ...requesterTenant, userId: approverTwo.id, membershipId: secondMembership.id,
      permissions: new Set([PERMISSIONS.approvalsDecide]),
    };

    const workflow = await createApprovalWorkflow(requesterTenant, {
      name: "Expense approval",
      subjectType: "TEST_EXPENSE",
      steps: [
        { name: "Department review", approverMembershipId: firstMembership.id },
        { name: "Finance review", approverMembershipId: secondMembership.id },
      ],
    });
    expect(workflow.steps).toHaveLength(2);
    expect(await listApprovalWorkflows(requesterTenant)).toHaveLength(1);

    const request = await submitApprovalRequest(requesterTenant, {
      workflowId: workflow.id, subjectType: "TEST_EXPENSE", subjectId: "EXP-TEST-1", title: "Review expense EXP-TEST-1",
    });
    expect(request.status).toBe("PENDING");
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: approverOne.id, type: "approvals.action_required" } })).toBe(1);
    expect((await listMyPendingApprovals(firstTenant)).map((item) => item.id)).toContain(request.id);
    expect(await listMyPendingApprovals(secondTenant)).toHaveLength(0);
    await expect(decideApprovalRequest(requesterTenant, request.id, { decision: "APPROVE" })).rejects.toThrow("Missing required permission");
    await expect(decideApprovalRequest({ ...requesterTenant, permissions: new Set([PERMISSIONS.approvalsDecide]) }, request.id, { decision: "APPROVE" })).rejects.toThrow("cannot approve your own request");

    await expect(decideApprovalRequest({ ...firstTenant, organizationId: otherOrganization.id }, request.id, { decision: "APPROVE" })).rejects.toThrow("Pending approval request not found.");
    await expect(decideApprovalRequest({ ...firstTenant, userId: outsider.id, membershipId: outsiderMembership.id }, request.id, { decision: "APPROVE" })).rejects.toThrow("not assigned");

    const firstDecision = await decideApprovalRequest(firstTenant, request.id, { decision: "APPROVE", comment: "Department review complete." });
    expect(firstDecision.status).toBe("PENDING");
    expect(firstDecision.currentStepOrder).toBe(2);
    expect(await listMyPendingApprovals(firstTenant)).toHaveLength(0);
    expect((await listMyPendingApprovals(secondTenant)).map((item) => item.id)).toContain(request.id);

    const finalDecision = await decideApprovalRequest(secondTenant, request.id, { decision: "APPROVE", comment: "Budget confirmed." });
    expect(finalDecision.status).toBe("APPROVED");
    expect(finalDecision.decisions).toHaveLength(2);
    expect(finalDecision.completedAt).toBeInstanceOf(Date);
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: requester.id, type: "approvals.completed" } })).toBe(1);
    await expect(decideApprovalRequest(secondTenant, request.id, { decision: "APPROVE" })).rejects.toThrow("Pending approval request not found.");
    expect(await prisma.auditEvent.count({ where: { organizationId: organization.id, entityType: "ApprovalRequest", entityId: request.id } })).toBe(3);
    const inFlightRequest = await submitApprovalRequest(requesterTenant, {
      workflowId: workflow.id, subjectType: "TEST_EXPENSE", subjectId: "EXP-TEST-2", title: "Existing request keeps its workflow",
    });
    const replacement = await createApprovalWorkflow(requesterTenant, {
      name: "Expense approval v2",
      subjectType: "TEST_EXPENSE",
      steps: [{ name: "Updated finance review", approverMembershipId: secondMembership.id }],
    });
    expect(replacement.isActive).toBe(true);
    expect((await prisma.approvalWorkflow.findUniqueOrThrow({ where: { id: workflow.id } })).isActive).toBe(false);
    expect(await prisma.approvalWorkflow.count({ where: { organizationId: organization.id, subjectType: "TEST_EXPENSE", isActive: true } })).toBe(1);
    const persistedRequest = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: inFlightRequest.id }, include: { workflow: { include: { steps: true } } } });
    expect(persistedRequest.workflowId).toBe(workflow.id);
    expect(persistedRequest.workflow.steps).toHaveLength(2);
    expect((await decideApprovalRequest(firstTenant, inFlightRequest.id, { decision: "APPROVE" })).currentStepOrder).toBe(2);
    expect((await decideApprovalRequest(secondTenant, inFlightRequest.id, { decision: "APPROVE" })).status).toBe("APPROVED");
  });

  it("rejects a request and prevents workflow targets outside the organization", async () => {
    const suffix = randomUUID();
    const [requester, approver] = await Promise.all([
      prisma.user.create({ data: { email: `approval-rejecter-${suffix}@example.invalid` } }),
      prisma.user.create({ data: { email: `approval-reject-approver-${suffix}@example.invalid` } }),
    ]);
    userIds.push(requester.id, approver.id);
    const organization = await prisma.organization.create({ data: { name: "Approval rejection tenant", slug: `approval-reject-${suffix}` } });
    const otherOrganization = await prisma.organization.create({ data: { name: "Foreign approval tenant", slug: `approval-foreign-${suffix}` } });
    organizationIds.push(organization.id, otherOrganization.id);
    const [requesterMembership, approverMembership, foreignMembership] = await Promise.all([
      prisma.membership.create({ data: { organizationId: organization.id, userId: requester.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: organization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() } }),
      prisma.membership.create({ data: { organizationId: otherOrganization.id, userId: approver.id, status: "ACTIVE", joinedAt: new Date() } }),
    ]);
    const tenant: TenantContext = {
      organizationId: organization.id, organizationName: organization.name, organizationSlug: organization.slug,
      userId: requester.id, membershipId: requesterMembership.id,
      permissions: new Set([PERMISSIONS.approvalsManage, PERMISSIONS.approvalsSubmit]),
    };
    await expect(createApprovalWorkflow(tenant, {
      name: "Invalid workflow", subjectType: "TEST_EXPENSE", steps: [{ name: "Foreign reviewer", approverMembershipId: foreignMembership.id }],
    })).rejects.toThrow("active member of this organization");

    const workflow = await createApprovalWorkflow(tenant, {
      name: "Expense approval", subjectType: "TEST_EXPENSE", steps: [{ name: "Manager review", approverMembershipId: approverMembership.id }],
    });
    const request = await submitApprovalRequest(tenant, {
      workflowId: workflow.id, subjectType: "TEST_EXPENSE", subjectId: "EXP-001", title: "Review expense",
    });
    const approverTenant: TenantContext = {
      ...tenant, userId: approver.id, membershipId: approverMembership.id,
      permissions: new Set([PERMISSIONS.approvalsDecide]),
    };
    const rejected = await decideApprovalRequest(approverTenant, request.id, { decision: "REJECT", comment: "Insufficient documentation." });
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.decisions[0].comment).toBe("Insufficient documentation.");
    expect(await prisma.notification.count({ where: { organizationId: organization.id, recipientUserId: requester.id, type: "approvals.rejected" } })).toBe(1);
  });
});
