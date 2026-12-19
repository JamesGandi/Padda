"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenPermissionError } from "@/lib/permissions";
import { requireTenantContext } from "@/lib/tenant";
import { seedStarterChartOfAccounts } from "@/modules/finance/general-ledger";

export async function seedStarterChartAction(): Promise<void> {
  try { await seedStarterChartOfAccounts(await requireTenantContext()); }
  catch (error) { if (error instanceof ForbiddenPermissionError) redirect("/workspace/finance/ledger?error=forbidden"); throw error; }
  revalidatePath("/workspace/finance/ledger");
  redirect("/workspace/finance/ledger?seeded=1");
}
