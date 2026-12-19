"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { archiveCustomer, archiveSupplier, BusinessContactCodeUnavailableError, createCustomer, createSupplier, updateCustomer, updateSupplier } from "@/modules/parties/business-contacts";

function readContact(formData: FormData) {
  return { code: String(formData.get("code") ?? ""), name: String(formData.get("name") ?? ""), email: String(formData.get("email") ?? ""), phone: String(formData.get("phone") ?? ""), taxId: String(formData.get("taxId") ?? ""), address: String(formData.get("address") ?? ""), notes: String(formData.get("notes") ?? "") };
}

export async function createCustomerAction(formData: FormData): Promise<void> {
  try { await createCustomer(await requireTenantContext(), readContact(formData)); }
  catch (error) { if (error instanceof BusinessContactCodeUnavailableError) redirect("/workspace/parties?error=customer-code"); if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?created=customer");
}

export async function createSupplierAction(formData: FormData): Promise<void> {
  try { await createSupplier(await requireTenantContext(), readContact(formData)); }
  catch (error) { if (error instanceof BusinessContactCodeUnavailableError) redirect("/workspace/parties?error=supplier-code"); if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?created=supplier");
}

export async function archiveCustomerAction(formData: FormData): Promise<void> {
  const id = String(formData.get("customerId") ?? "").trim(); if (!id) redirect("/workspace/parties?error=invalid");
  try { await archiveCustomer(await requireTenantContext(), id); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?archived=customer");
}

export async function archiveSupplierAction(formData: FormData): Promise<void> {
  const id = String(formData.get("supplierId") ?? "").trim(); if (!id) redirect("/workspace/parties?error=invalid");
  try { await archiveSupplier(await requireTenantContext(), id); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?archived=supplier");
}
export async function updateCustomerAction(formData: FormData): Promise<void> {
  const id = String(formData.get("customerId") ?? "").trim(); if (!id) redirect("/workspace/parties?error=invalid");
  try { await updateCustomer(await requireTenantContext(), id, readContact(formData)); }
  catch (error) { if (error instanceof BusinessContactCodeUnavailableError) redirect("/workspace/parties?error=customer-code"); if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?updated=customer");
}

export async function updateSupplierAction(formData: FormData): Promise<void> {
  const id = String(formData.get("supplierId") ?? "").trim(); if (!id) redirect("/workspace/parties?error=invalid");
  try { await updateSupplier(await requireTenantContext(), id, readContact(formData)); }
  catch (error) { if (error instanceof BusinessContactCodeUnavailableError) redirect("/workspace/parties?error=supplier-code"); if (error instanceof ForbiddenPermissionError) redirect("/workspace/parties?error=forbidden"); throw error; }
  revalidatePath("/workspace/parties"); redirect("/workspace/parties?updated=supplier");
}
