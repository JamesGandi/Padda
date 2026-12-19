import type { TenantContext } from "@/lib/tenant";

export const PERMISSIONS = {
  organizationRead: "organization.read",
  organizationManage: "organization.manage",
  membersRead: "members.read",
  membersManage: "members.manage",
  rolesManage: "roles.manage",
  auditRead: "audit.read",
  customersRead: "customers.read",
  customersManage: "customers.manage",
  suppliersRead: "suppliers.read",
  suppliersManage: "suppliers.manage",
  productsRead: "inventory.products.read",
  productsManage: "inventory.products.manage",
  warehousesRead: "inventory.warehouses.read",
  warehousesManage: "inventory.warehouses.manage",
  stockRead: "inventory.stock.read",
  stockReceive: "inventory.stock.receive",
  stockIssue: "inventory.stock.issue",
  stockAdjust: "inventory.stock.adjust",
  salesRead: "sales.read",
  salesManage: "sales.manage",
  invoicesRead: "invoices.read",
  invoicesManage: "invoices.manage",
  procurementRead: "procurement.read",
  procurementManage: "procurement.manage",
  financeRead: "finance.read",
  financeManage: "finance.manage",
  expensesRead: "expenses.read",
  expensesManage: "expenses.manage",
  employeesRead: "employees.read",
  employeesManage: "employees.manage",
  ledgerRead: "finance.ledger.read",
  ledgerManage: "finance.ledger.manage",
  reportsRead: "reports.read",
  documentsRead: "documents.read",
  documentsManage: "documents.manage",
  approvalsRead: "approvals.read",
  approvalsManage: "approvals.manage",
  approvalsSubmit: "approvals.submit",
  approvalsDecide: "approvals.decide",
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_DEFINITIONS: ReadonlyArray<{
  key: PermissionKey;
  description: string;
}> = [
  { key: PERMISSIONS.organizationRead, description: "View organization settings." },
  { key: PERMISSIONS.organizationManage, description: "Manage organization settings." },
  { key: PERMISSIONS.membersRead, description: "View organization members." },
  { key: PERMISSIONS.membersManage, description: "Invite and manage organization members." },
  { key: PERMISSIONS.rolesManage, description: "Manage roles and role permissions." },
  { key: PERMISSIONS.auditRead, description: "View organization audit history." },
  { key: PERMISSIONS.customersRead, description: "View customer records." },
  { key: PERMISSIONS.customersManage, description: "Create, update and archive customer records." },
  { key: PERMISSIONS.suppliersRead, description: "View supplier records." },
  { key: PERMISSIONS.suppliersManage, description: "Create, update and archive supplier records." },
  { key: PERMISSIONS.productsRead, description: "View the product catalogue." },
  { key: PERMISSIONS.productsManage, description: "Create and update products." },
  { key: PERMISSIONS.warehousesRead, description: "View warehouses." },
  { key: PERMISSIONS.warehousesManage, description: "Create and update warehouses." },
  { key: PERMISSIONS.stockRead, description: "View stock balances and movements." },
  { key: PERMISSIONS.stockReceive, description: "Record stock receipts." },
  { key: PERMISSIONS.stockIssue, description: "Record stock issues." },
  { key: PERMISSIONS.stockAdjust, description: "Record stock adjustments and transfers." },
  { key: PERMISSIONS.salesRead, description: "View sales records." },
  { key: PERMISSIONS.salesManage, description: "Manage sales records." },
  { key: PERMISSIONS.invoicesRead, description: "View customer invoices." },
  { key: PERMISSIONS.invoicesManage, description: "Create and issue customer invoices." },
  { key: PERMISSIONS.procurementRead, description: "View procurement records." },
  { key: PERMISSIONS.procurementManage, description: "Manage procurement records." },
  { key: PERMISSIONS.financeRead, description: "View financial records." },
  { key: PERMISSIONS.financeManage, description: "Manage financial records." },
  { key: PERMISSIONS.expensesRead, description: "View organization expenses." },
  { key: PERMISSIONS.expensesManage, description: "Create and manage expense claims." },
  { key: PERMISSIONS.employeesRead, description: "View organization employee records." },
  { key: PERMISSIONS.employeesManage, description: "Create and update employee records and employment status." },
  { key: PERMISSIONS.ledgerRead, description: "View the chart of accounts and general ledger." },
  { key: PERMISSIONS.ledgerManage, description: "Manage accounts and create, post, or reverse journal entries." },
  { key: PERMISSIONS.reportsRead, description: "View business reports." },
  { key: PERMISSIONS.documentsRead, description: "View organization documents and download authorized files." },
  { key: PERMISSIONS.documentsManage, description: "Upload, update and archive organization documents." },
  { key: PERMISSIONS.approvalsRead, description: "View approval requests and workflow history." },
  { key: PERMISSIONS.approvalsManage, description: "Configure organization approval workflows." },
  { key: PERMISSIONS.approvalsSubmit, description: "Submit business records for approval." },
  { key: PERMISSIONS.approvalsDecide, description: "Approve or reject assigned workflow steps." },
];

export class ForbiddenPermissionError extends Error {
  constructor(permission: string) {
    super(`Missing required permission: ${permission}`);
    this.name = "ForbiddenPermissionError";
  }
}

export function hasPermission(
  tenant: TenantContext,
  permission: PermissionKey,
): boolean {
  return tenant.permissions.has(permission);
}

export function assertPermission(
  tenant: TenantContext,
  permission: PermissionKey,
): void {
  if (!hasPermission(tenant, permission)) {
    throw new ForbiddenPermissionError(permission);
  }
}
