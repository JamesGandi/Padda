"use client";

export function PrintCertificateButton() {
  return <button type="button" onClick={() => window.print()} className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Print certificate</button>;
}
