import "server-only";

import { prisma } from "@/lib/prisma";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import type { TenantContext } from "@/lib/tenant";

/**
 * Dashboard counts are intentionally permission-aware: the workspace landing
 * page must not reveal the existence or volume of records from modules a
 * member is not allowed to read.
 */
export async function getBusinessDashboard(tenant: TenantContext) {
  const can = {
    products: hasPermission(tenant, PERMISSIONS.productsRead),
    stock: hasPermission(tenant, PERMISSIONS.stockRead),
    customers: hasPermission(tenant, PERMISSIONS.customersRead),
    suppliers: hasPermission(tenant, PERMISSIONS.suppliersRead),
    sales: hasPermission(tenant, PERMISSIONS.salesRead),
    invoices: hasPermission(tenant, PERMISSIONS.invoicesRead),
    procurement: hasPermission(tenant, PERMISSIONS.procurementRead),
    finance: hasPermission(tenant, PERMISSIONS.financeRead),
    ledger: hasPermission(tenant, PERMISSIONS.ledgerRead),
  };

  const [
    products,
    customers,
    suppliers,
    salesOrders,
    openSalesOrders,
    purchaseOrders,
    openPurchaseOrders,
    invoices,
    unpaidInvoices,
    supplierBills,
    issuedSupplierBills,
    stockMovements,
    postedJournals,
  ] = await Promise.all([
    can.products ? prisma.product.count({ where: { organizationId: tenant.organizationId, isActive: true } }) : null,
    can.customers ? prisma.customer.count({ where: { organizationId: tenant.organizationId, isActive: true } }) : null,
    can.suppliers ? prisma.supplier.count({ where: { organizationId: tenant.organizationId, isActive: true } }) : null,
    can.sales ? prisma.salesOrder.count({ where: { organizationId: tenant.organizationId } }) : null,
    can.sales ? prisma.salesOrder.count({ where: { organizationId: tenant.organizationId, status: { in: ["DRAFT", "CONFIRMED"] } } }) : null,
    can.procurement ? prisma.purchaseOrder.count({ where: { organizationId: tenant.organizationId } }) : null,
    can.procurement ? prisma.purchaseOrder.count({ where: { organizationId: tenant.organizationId, status: { in: ["DRAFT", "APPROVED", "PARTIALLY_RECEIVED"] } } }) : null,
    can.invoices ? prisma.salesInvoice.count({ where: { organizationId: tenant.organizationId } }) : null,
    can.invoices ? prisma.salesInvoice.count({ where: { organizationId: tenant.organizationId, status: { in: ["ISSUED", "PARTIALLY_PAID"] } } }) : null,
    can.finance ? prisma.supplierBill.count({ where: { organizationId: tenant.organizationId } }) : null,
    can.finance ? prisma.supplierBill.count({ where: { organizationId: tenant.organizationId, status: "ISSUED" } }) : null,
    can.stock ? prisma.stockMovement.count({ where: { organizationId: tenant.organizationId } }) : null,
    can.ledger ? prisma.journalEntry.count({ where: { organizationId: tenant.organizationId, status: "POSTED" } }) : null,
  ]);

  return {
    products,
    customers,
    suppliers,
    salesOrders,
    openSalesOrders,
    purchaseOrders,
    openPurchaseOrders,
    invoices,
    unpaidInvoices,
    supplierBills,
    issuedSupplierBills,
    stockMovements,
    postedJournals,
    visibleMetricCount: Object.values(can).filter(Boolean).length,
  };
}
