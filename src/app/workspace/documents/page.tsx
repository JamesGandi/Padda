import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listOrganizationDocuments } from "@/modules/documents/document-management";
import { archiveDocumentAction } from "./actions";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Props = { searchParams: Promise<{ archived?: string; error?: string }> };

export default async function DocumentsPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }

  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.documentsRead);
  const canManage = hasPermission(tenant, PERMISSIONS.documentsManage);
  const documents = canRead ? await listOrganizationDocuments(tenant) : [];

  return <main className="mx-auto min-h-screen max-w-6xl px-5 py-10">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
      <div><Link href="/workspace" className="text-sm font-medium text-emerald-800">← Business workspace</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Documents</h1><p className="mt-1 text-sm text-slate-500">Organization-owned files and records.</p></div>
    </header>
    {params.archived && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Document archived. Stored bytes are retained pending the configured cleanup policy.</p>}
    {params.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{params.error === "forbidden" ? "Your role does not allow document management." : "The requested document could not be found."}</p>}
    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your organization role does not permit access to documents.</p> : <>
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Document register</h2><p className="mt-1 text-sm text-slate-500">Showing the latest 100 organization documents.</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{documents.length} records</span></div>
        {documents.length === 0 ? <p className="mt-6 rounded-lg bg-slate-50 p-5 text-sm text-slate-600">No documents have been registered yet. Secure upload and download workflows are the next development step.</p> : <div className="mt-5 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><tr><th className="pb-3 pr-4">Name</th><th className="pb-3 pr-4">Type</th><th className="pb-3 pr-4">Size</th><th className="pb-3 pr-4">Status</th><th className="pb-3">Uploaded</th>{canManage && <th className="pb-3">Actions</th>}</tr></thead><tbody className="divide-y divide-slate-100">{documents.map((document) => <tr key={document.id}><td className="py-3 pr-4 font-medium text-slate-900">{document.originalName}</td><td className="py-3 pr-4 text-slate-600">{document.mediaType}</td><td className="py-3 pr-4 tabular-nums text-slate-600">{formatBytes(document.sizeBytes)}</td><td className="py-3 pr-4 text-slate-600">{document.status.toLowerCase()}</td><td className="py-3 text-slate-600">{document.createdAt.toLocaleDateString()}</td>{canManage && <td className="py-3"><form action={archiveDocumentAction}><input type="hidden" name="documentId" value={document.id}/><button type="submit" className="text-xs font-semibold text-rose-700 hover:underline">Archive</button></form></td>}</tr>)}</tbody></table></div>}
      </section>
    </>}
  </main>;
}
