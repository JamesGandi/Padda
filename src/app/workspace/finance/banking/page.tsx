import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireTenantContext, UnauthorizedTenantContextError } from "@/lib/tenant";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { listBankAccounts, listBankTransactions } from "@/modules/finance/bank-management";
import { findBankTransactionMatchCandidates } from "@/modules/finance/bank-reconciliation";
import { createBankAccountAction, importBankStatementAction, matchBankTransactionAction } from "./actions";

type Props = { searchParams: Promise<{ account?: string; error?: string; created?: string; imported?: string; matched?: string }> };

export default async function BankingPage({ searchParams }: Props) {
  if (!(await getCurrentSession())) redirect("/onboarding");
  let tenant;
  try { tenant = await requireTenantContext(); }
  catch (error) { if (error instanceof UnauthorizedTenantContextError) redirect("/onboarding"); throw error; }
  const params = await searchParams;
  const canRead = hasPermission(tenant, PERMISSIONS.financeRead);
  const canManage = hasPermission(tenant, PERMISSIONS.financeManage);
  const accounts = canRead ? await listBankAccounts(tenant) : [];
  const selected = accounts.find((account) => account.id === params.account) ?? accounts[0];
  const [transactions, ledgerAccounts, organization] = await Promise.all([
    selected ? listBankTransactions(tenant, selected.id) : Promise.resolve([]),
    canManage ? prisma.chartOfAccount.findMany({ where: { organizationId: tenant.organizationId, isActive: true, type: "ASSET" }, orderBy: { code: "asc" } }) : Promise.resolve([]),
    prisma.organization.findUnique({ where: { id: tenant.organizationId }, select: { currency: true } }),
  ]);
  const unmatched = transactions.filter((transaction) => transaction.status === "UNMATCHED").length;
  const candidateGroups = canManage ? await Promise.all(transactions.filter((transaction) => transaction.status === "UNMATCHED").map(async (transaction) => ({ transactionId: transaction.id, candidates: await findBankTransactionMatchCandidates(tenant, transaction.id) }))) : [];
  const candidatesByTransaction = new Map(candidateGroups.map((group) => [group.transactionId, group.candidates]));
  return <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
      <div><Link href="/workspace/finance/ledger" className="text-sm font-medium text-emerald-800">← General ledger</Link><h1 className="mt-2 text-2xl font-bold tracking-tight">Banking & reconciliation</h1><p className="mt-1 text-sm text-slate-500">Register business bank accounts and import statement transactions for reconciliation.</p></div>
      <div className="flex gap-2"><Link href="/workspace/finance/payables" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Payables</Link><Link href="/workspace/finance/receivables" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Receivables</Link></div>
    </header>
    {params.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{params.error === "forbidden" ? "You do not have permission to perform that operation." : "The bank account or statement could not be saved. Check the supplied details and CSV format."}</p>}
    {params.created && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Bank account created.</p>}
    {params.imported && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Statement import completed. Duplicate references were skipped.</p>}
    {params.matched && <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Statement transaction matched to the ledger.</p>}
    {params.error === "match" && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">The selected ledger match is no longer available or does not match the statement amount. Refresh and try again.</p>}
    {!canRead ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">You do not have permission to view banking.</p> : <>
      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Bank accounts</p><p className="mt-2 text-3xl font-semibold">{accounts.length}</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Statement transactions</p><p className="mt-2 text-3xl font-semibold">{transactions.length}</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Awaiting reconciliation</p><p className="mt-2 text-3xl font-semibold">{unmatched}</p></article>
      </section>
      {canManage && <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5"><h2 className="mb-3 text-lg font-semibold">Add bank account</h2><form action={createBankAccountAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 text-sm">Account display name<input name="name" required maxLength={100} placeholder="Main operating account" className="rounded border border-slate-300 px-3 py-2" /></label>
        <label className="grid gap-1 text-sm">Bank name<input name="bankName" required maxLength={100} className="rounded border border-slate-300 px-3 py-2" /></label>
        <label className="grid gap-1 text-sm">Last four account digits<input name="accountNumberLast4" required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} className="rounded border border-slate-300 px-3 py-2" /></label>
        <label className="grid gap-1 text-sm">Currency<input name="currency" required defaultValue={organization?.currency ?? "NGN"} maxLength={3} className="rounded border border-slate-300 px-3 py-2 uppercase" /></label>
        <label className="grid gap-1 text-sm">Linked ledger asset account<select name="accountId" required className="rounded border border-slate-300 px-3 py-2">{ledgerAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm">Opening balance<input name="openingBalance" type="number" min="0" step="0.0001" defaultValue="0" className="rounded border border-slate-300 px-3 py-2" /></label>
        <div className="sm:col-span-2 lg:col-span-3"><button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Add bank account</button></div>
      </form></section>}
      <section className="mb-8"><h2 className="mb-3 text-lg font-semibold">Bank accounts</h2>{accounts.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No bank accounts registered yet.</p> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{accounts.map((account) => <Link key={account.id} href={"/workspace/finance/banking?account="+account.id} className={"rounded-xl border bg-white p-4 "+(selected?.id === account.id ? "border-emerald-700" : "border-slate-200")}><p className="font-semibold">{account.name}</p><p className="mt-1 text-sm text-slate-500">{account.bankName} · •••• {account.accountNumberLast4}</p><p className="mt-2 text-xs text-slate-500">{account.currency} · Ledger {account.ledgerAccount.code}</p><p className="mt-1 text-xs text-slate-500">{account._count.transactions} statement rows</p></Link>)}</div>}</section>
      {canManage && selected && <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5"><h2 className="mb-2 text-lg font-semibold">Import bank statement</h2><p className="mb-3 text-sm text-slate-500">Paste CSV rows in this exact order, without a header: date,description,reference,amount,currency,direction. Use DEBIT or CREDIT. Quoted fields may contain commas; use standard CSV double-quote escaping.</p><form action={importBankStatementAction} className="grid gap-3"><input type="hidden" name="bankAccountId" value={selected.id} /><textarea name="statementCsv" required rows={6} placeholder={"2026-12-01,Customer transfer,REF001,25000.00,NGN,CREDIT\n2026-12-02,Office rent,REF002,80000.00,NGN,DEBIT"} className="w-full rounded border border-slate-300 px-3 py-2 font-mono text-xs" /><button className="justify-self-start rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Import statement rows</button></form></section>}
      <section><h2 className="mb-3 text-lg font-semibold">Statement transactions {selected ? "· "+selected.name : ""}</h2>{transactions.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No statement transactions have been imported for this account.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-3">Date</th><th className="px-3 py-3">Description</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Direction</th><th className="px-3 py-3 text-right">Amount</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Ledger match</th></tr></thead><tbody className="divide-y divide-slate-100">{transactions.map((transaction) => { const candidates = candidatesByTransaction.get(transaction.id) ?? []; return <tr key={transaction.id}><td className="px-3 py-3">{transaction.transactionDate.toLocaleDateString("en-NG")}</td><td className="px-3 py-3">{transaction.description}</td><td className="px-3 py-3">{transaction.reference ?? "—"}</td><td className="px-3 py-3">{transaction.direction}</td><td className="px-3 py-3 text-right tabular-nums">{transaction.currency} {transaction.amount.toFixed(2)}</td><td className="px-3 py-3"><span className={"rounded px-2 py-1 text-xs "+(transaction.status === "MATCHED" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")}>{transaction.status}</span></td><td className="px-3 py-3">{canManage && transaction.status === "UNMATCHED" ? candidates.length === 0 ? <span className="text-xs text-slate-500">No exact posted-ledger candidate</span> : <form action={matchBankTransactionAction} className="flex min-w-64 gap-2"><input type="hidden" name="bankTransactionId" value={transaction.id} /><select name="journalEntryLineId" required className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs">{candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.journalNumber} · {candidate.description} · {candidate.postingDate.toLocaleDateString("en-NG")}</option>)}</select><button className="rounded bg-emerald-800 px-2 py-1 text-xs font-semibold text-white">Match</button></form> : transaction.status === "MATCHED" ? <span className="text-xs text-emerald-800">Ledger line linked</span> : "—"}</td></tr>; })}</tbody></table></div>}</section>
    </>}
  </main>;
}
