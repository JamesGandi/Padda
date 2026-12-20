import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

type Props = { params: Promise<{ certificateId: string }> };

export default async function PrintWithholdingCertificatePage({ params }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) {
    if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding");
    throw error;
  }
  if (!hasPermission(tenant, PERMISSIONS.financeRead)) redirect("/workspace/finance/payables");
  const { certificateId } = await params;
  const certificate = await prisma.withholdingCertificate.findFirst({
    where: { id: certificateId, organizationId: tenant.organizationId },
  });
  if (!certificate) notFound();

  const date = (value: Date) => value.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
  const money = (value: { toFixed: (digits: number) => string }) => certificate.currency + " " + value.toFixed(2);

  return (
    <main className="mx-auto max-w-3xl px-6 py-10 text-slate-900 print:max-w-none print:px-0 print:py-0">
      <nav className="mb-6 flex items-center justify-between print:hidden">
        <Link href="/workspace/finance/payables" className="text-sm font-medium text-emerald-800">← Accounts payable</Link>
        <button type="button" onClick="window.print()" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Print certificate</button>
      </nav>
      <article className="border border-slate-300 bg-white p-8 print:border-0 print:p-0">
        <header className="border-b-2 border-slate-800 pb-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Supplier tax record</p>
          <h1 className="mt-2 text-2xl font-bold">Withholding tax certificate</h1>
          <p className="mt-2 text-sm text-slate-600">Certificate no. {certificate.certificateNumber}</p>
        </header>
        <section className="mt-7 grid grid-cols-2 gap-6 text-sm">
          <div><h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Deducting organization</h2><p className="font-semibold">{certificate.organizationName}</p></div>
          <div><h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Supplier / beneficiary</h2><p className="font-semibold">{certificate.supplierName}</p>{certificate.supplierTaxId && <p className="mt-1">Tax ID: {certificate.supplierTaxId}</p>}{certificate.supplierAddress && <p className="mt-1 whitespace-pre-line">{certificate.supplierAddress}</p>}</div>
        </section>
        <section className="mt-8">
          <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Underlying payment</h2>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-y border-slate-200 py-4 text-sm">
            <dt className="text-slate-500">Payment reference</dt><dd className="font-medium">{certificate.paymentNumber}</dd>
            <dt className="text-slate-500">Payment date</dt><dd className="font-medium">{date(certificate.paymentDate)}</dd>
            <dt className="text-slate-500">Tax code</dt><dd className="font-medium">{certificate.taxCode} — {certificate.taxName}</dd>
            <dt className="text-slate-500">Certificate issue date</dt><dd className="font-medium">{date(certificate.issuedAt)}</dd>
          </dl>
        </section>
        <section className="mt-8">
          <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Withholding calculation</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              <tr className="border-b border-slate-200"><th className="py-3 text-left font-medium text-slate-600">Withholding taxable base</th><td className="py-3 text-right tabular-nums">{money(certificate.withholdingBase)}</td></tr>
              <tr className="border-b border-slate-200"><th className="py-3 text-left font-medium text-slate-600">Withholding rate</th><td className="py-3 text-right tabular-nums">{certificate.withholdingRate.toFixed(4)}%</td></tr>
              <tr className="border-b-2 border-slate-800"><th className="py-4 text-left font-bold">Tax withheld</th><td className="py-4 text-right text-lg font-bold tabular-nums">{money(certificate.withholdingAmount)}</td></tr>
            </tbody>
          </table>
        </section>
        <section className="mt-10 grid grid-cols-2 gap-10 text-sm">
          <div className="border-t border-slate-400 pt-2"><p className="font-medium">Authorized by</p><p className="mt-1 text-xs text-slate-500">Name / signature / date</p></div>
          <div className="border-t border-slate-400 pt-2"><p className="font-medium">Received by</p><p className="mt-1 text-xs text-slate-500">Name / signature / date</p></div>
        </section>
        <footer className="mt-10 border-t border-slate-200 pt-4 text-xs leading-5 text-slate-500">
          This document reproduces the internal withholding record held by {certificate.organizationName}. It is not a representation that this layout meets any tax authority's statutory certificate requirements. Confirm the required format, identifiers, signatures and filing obligations with the relevant authority.
        </footer>
      </article>
      <style>{`@media print { @page { size: A4; margin: 18mm; } body { background: white !important; } }`}</style>
    </main>
  );
}
