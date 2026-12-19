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
