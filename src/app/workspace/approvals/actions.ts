"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { decideApprovalRequest } from "@/modules/approvals/approval-service";

export async function decideApprovalAction(formData: FormData): Promise<void> {
  const requestId = String(formData.get("requestId") ?? "").trim();
  const decision = String(formData.get("decision") ?? "").trim();
  const comment = String(formData.get("comment") ?? "");
  if (!requestId || (decision !== "APPROVE" && decision !== "REJECT")) {
    redirect("/workspace/approvals?error=invalid");
  }
  try {
    await decideApprovalRequest(await requireTenantContext(), requestId, {
      decision: decision as "APPROVE" | "REJECT",
      comment,
    });
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    if (error instanceof Error && error.message === "Pending approval request not found.") redirect("/workspace/approvals?error=unavailable");
    if (error instanceof Error && error.message.includes("not assigned")) redirect("/workspace/approvals?error=forbidden");
    throw error;
  }
  revalidatePath("/workspace/approvals");
  redirect("/workspace/approvals?updated=1");
}


export async function createApprovalWorkflowAction(formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  const subjectType = String(formData.get("subjectType") ?? "").trim();
  const steps: { name: string; approverRoleId?: string; approverMembershipId?: string }[] = [];
  for (let index = 1; index <= 5; index += 1) {
    const stepName = String(formData.get(`step${index}Name`) ?? "").trim();
    const target = String(formData.get(`step${index}Target`) ?? "").trim();
    if (!stepName && !target) continue;
    if (!stepName || !target) redirect("/workspace/approvals?error=workflow");
    if (target.startsWith("role:")) steps.push({ name: stepName, approverRoleId: target.slice(5) });
    else if (target.startsWith("member:")) steps.push({ name: stepName, approverMembershipId: target.slice(7) });
    else redirect("/workspace/approvals?error=workflow");
  }
  try {
    const { createApprovalWorkflow } = await import("@/modules/approvals/approval-service");
    await createApprovalWorkflow(await requireTenantContext(), { name, subjectType, steps });
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    if (error instanceof Error && /permission/i.test(error.message)) redirect("/workspace/approvals?error=forbidden");
    if (error instanceof Error && /workflow|step|approver|role|member|subject/i.test(error.message)) redirect("/workspace/approvals?error=workflow");
    throw error;
  }
  revalidatePath("/workspace/approvals");
  redirect("/workspace/approvals?configured=1");
}
