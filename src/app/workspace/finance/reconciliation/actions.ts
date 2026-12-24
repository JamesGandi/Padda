"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { initializeCustomerAllocationEventHistory } from "@/modules/finance/customer-allocation-event-history";

export async function initializeCustomerAllocationHistoryAction(formData: FormData): Promise<void> {
  if (String(formData.get("confirmation") ?? "") !== "INITIALIZE") {
    redirect("/workspace/finance/reconciliation?error=allocation-history");
  }
  try {
    await initializeCustomerAllocationEventHistory(await requireTenantContext());
  } catch (error) {
    if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/reconciliation?error=forbidden");
    if (error instanceof Error && /already been initialized|history does not match|event dated before|non-positive|cutover/i.test(error.message)) {
      redirect("/workspace/finance/reconciliation?error=allocation-history");
    }
    throw error;
  }
  revalidatePath("/workspace/finance/reconciliation");
  redirect("/workspace/finance/reconciliation?initialized=1");
}
