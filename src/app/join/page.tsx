"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Shield, CheckCircle2, ArrowRight, Loader2 } from "lucide-react";

interface ShiftOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

function JoinWorkspaceForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialCode = (searchParams.get("code") || searchParams.get("join") || "").toUpperCase();

  const [joinCode, setJoinCode] = useState(initialCode);
  const [orgName, setOrgName] = useState<string | null>(null);
  const [shifts, setShifts] = useState<ShiftOption[]>([]);
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const [fullName, setFullName] = useState("");
  const [position, setPosition] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [joinedCode, setJoinedCode] = useState<string | null>(null);

  const verifyCode = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (clean.length < 3) return;
    setVerifying(true);
    setCodeError(null);
    try {
      const res = await fetch(`/api/join?code=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok) {
        setOrgName(null);
        setShifts([]);
        setCodeError(data.error || "Kode gabung tidak ditemukan.");
        return;
      }
      setOrgName(data.organization.name);
      setShifts(data.shifts || []);
      if (data.shifts?.[0]?.id) setShiftId(data.shifts[0].id);
    } catch {
      setCodeError("Gagal memeriksa kode gabung.");
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      void verifyCode(initialCode);
    }
  }, [initialCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          joinCode: joinCode.trim().toUpperCase(),
          fullName: fullName.trim(),
          position: position.trim() || undefined,
          email: email.trim(),
          username: username.trim(),
          password,
          bankAccount: bankAccount.trim() || undefined,
          shiftId: shiftId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data.error || "Gagal mendaftar.");
        return;
      }
      setJoinedCode(data.employee?.employeeId || "OK");
    } catch {
      setSubmitError("Terjadi kesalahan jaringan.");
    } finally {
      setSubmitting(false);
    }
  };

  if (joinedCode) {
    return (
      <div className="min-h-screen bg-[#f5f5f7] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl border border-black/10 p-7 text-center shadow-sm space-y-4">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#34c759]/15 text-[#34c759] flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-[#1d1d1f]">Pendaftaran Berhasil</h1>
          <p className="text-sm text-[#6e6e73]">
            Anda telah bergabung ke <strong className="text-[#1d1d1f]">{orgName}</strong> dengan ID{" "}
            <strong className="font-mono text-[#0071e3]">{joinedCode}</strong>.
          </p>
          <button
            type="button"
            onClick={() => router.push("/login")}
            className="w-full h-11 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white font-semibold text-sm inline-flex items-center justify-center gap-2"
          >
            <span>Masuk ke Aplikasi Absensi</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f5f7] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-black/10 p-6 sm:p-7 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0071e3] text-white flex items-center justify-center">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#1d1d1f] leading-tight">
              Gabung Workspace AiraPay
            </h1>
            <p className="text-xs text-[#6e6e73]">
              Daftar sebagai karyawan menggunakan kode gabung toko
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="SENJA-492"
            className="flex-1 h-10 px-3.5 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm font-mono font-semibold uppercase tracking-wider focus:outline-none focus:border-[#0071e3]"
          />
          <button
            type="button"
            onClick={() => void verifyCode(joinCode)}
            disabled={verifying}
            className="h-10 px-4 rounded-xl bg-[#f5f5f7] hover:bg-[#e8e8ed] border border-black/10 text-xs font-semibold text-[#1d1d1f]"
          >
            {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : "Cek Kode"}
          </button>
        </div>

        {codeError && (
          <div className="p-3 rounded-xl bg-[#ff3b30]/10 text-[#ff3b30] text-xs font-medium">
            {codeError}
          </div>
        )}

        {orgName && (
          <form onSubmit={handleSubmit} className="space-y-3.5 pt-1 border-t border-black/10">
            <div className="p-3 rounded-xl bg-[#0071e3]/10 text-[#0071e3] text-xs font-semibold">
              Toko terverifikasi: {orgName}
            </div>

            {submitError && (
              <div className="p-3 rounded-xl bg-[#ff3b30]/10 text-[#ff3b30] text-xs font-medium">
                {submitError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Nama Lengkap</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Reza Mahendra"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Posisi</label>
                <input
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder="Barista"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Username</label>
                <input
                  required
                  minLength={3}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="reza.barista"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="reza@email.com"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Kata Sandi</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 karakter"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Rekening Gaji</label>
                <input
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  placeholder="BCA 1234567890"
                  className="w-full h-10 px-3 rounded-xl border border-black/15 bg-white text-[#1d1d1f] placeholder:text-[#86868b] text-sm"
                />
              </div>
            </div>

            {shifts.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-[#1d1d1f] mb-1">Shift</label>
                <select
                  value={shiftId}
                  onChange={(e) => setShiftId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-black/15 text-sm bg-white text-[#1d1d1f]"
                >
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.startTime}–{s.endTime})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white font-semibold text-sm disabled:opacity-60"
            >
              {submitting ? "Mendaftarkan..." : "Daftar & Gabung Toko"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function JoinPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f5f5f7]" />}>
      <JoinWorkspaceForm />
    </Suspense>
  );
}
