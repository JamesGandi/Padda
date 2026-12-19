"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { archiveOrganizationDocument } from "@/modules/documents/document-management";

export async function archiveDocumentAction(formData: FormData): Promise<void> {
  const documentId = String(formData.get("documentId") ?? "").trim();
  if (!documentId) redirect("/workspace/documents?error=invalid");
  try {
    await archiveOrganizationDocument(await requireTenantContext(), documentId);
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/documents?error=forbidden");
    if (error instanceof Error && error.message === "Document not found.") redirect("/workspace/documents?error=not-found");
    throw error;
  }
  revalidatePath("/workspace/documents");
  redirect("/workspace/documents?archived=1");
}
