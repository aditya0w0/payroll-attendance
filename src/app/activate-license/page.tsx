"use client";

import React, { useState } from "react";
import Link from "next/link";

export default function ActivateLicensePage() {
  const [licenseKey, setLicenseKey] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    organizationName: string;
    joinCode: string | null;
    ownerEmail: string;
    planCode: string;
    maxEmployees: number;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/activate-license", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          licenseKey: licenseKey.trim().toUpperCase(),
          businessName: businessName.trim(),
          ownerEmail: ownerEmail.trim().toLowerCase(),
          ownerName: ownerName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Aktivasi lisensi gagal.");
        return;
      }
      setResult({
        organizationName: data.organization.name,
        joinCode: data.organization.joinCode,
        ownerEmail: data.ownerEmail,
        planCode: data.organization.planCode,
        maxEmployees: data.organization.maxEmployees,
      });
    } catch {
      setError("Koneksi gagal. Coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-black/10 shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-[#007aff]/10 text-[#007aff] flex items-center justify-center">
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="7.5" cy="15.5" r="5.5" />
              <path d="m21 2-9.6 9.6" />
              <path d="m15.5 7.5 3 3L22 7l-3-3" />
            </svg>
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Aktivasi Lisensi Zulkan</h1>
            <p className="text-xs text-[#6e6e73]">Buat workspace bisnis baru dengan license key.</p>
          </div>
        </div>

        {result ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#34c759]/10 border border-[#34c759]/25 p-4 flex items-start gap-3">
              <svg className="w-5 h-5 text-[#248a3d] shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              <div className="text-sm space-y-1">
                <p className="font-semibold text-[#1d1d1f]">{result.organizationName} aktif</p>
                <p className="text-xs text-[#3c3c43]">
                  Paket {result.planCode} · Kuota{" "}
                  {result.maxEmployees === 0 ? "Unlimited" : `${result.maxEmployees} karyawan`}
                </p>
                <p className="text-xs text-[#3c3c43]">Login Owner: {result.ownerEmail}</p>
              </div>
            </div>
            {result.joinCode && (
              <div className="rounded-xl bg-[#f5f5f7] border border-black/10 p-3">
                <p className="text-[11px] font-medium text-[#6e6e73] uppercase tracking-wider">
                  Kode Gabung Karyawan
                </p>
                <p className="mt-1 font-mono text-base font-semibold text-[#007aff]">
                  {result.joinCode}
                </p>
              </div>
            )}
            <Link
              href="/"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#007aff] hover:bg-[#0066d6] text-white text-sm font-medium py-2.5 transition"
            >
              Unduh &amp; Masuk di Zulkan Desktop
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="rounded-xl bg-[#ff3b30]/10 border border-[#ff3b30]/25 px-3.5 py-2.5 text-xs text-[#d70015]">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[#3c3c43] mb-1">License Key</label>
              <input
                type="text"
                required
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                placeholder="AIRA-XXXX-XXXX-XXXX"
                className="w-full rounded-xl border border-black/15 px-3.5 py-2.5 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3c3c43] mb-1">Nama Usaha</label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Kopi Senja Kemang"
                className="w-full rounded-xl border border-black/15 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3c3c43] mb-1">Email Owner</label>
              <input
                type="email"
                required
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                placeholder="owner@bisnis.com"
                className="w-full rounded-xl border border-black/15 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3c3c43] mb-1">Nama Owner (opsional)</label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Budi Santoso"
                className="w-full rounded-xl border border-black/15 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#007aff] hover:bg-[#0066d6] disabled:opacity-50 text-white text-sm font-medium py-2.5 transition"
            >
              {loading ? "Mengaktifkan..." : "Aktifkan Workspace"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
