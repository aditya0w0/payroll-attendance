import Link from "next/link";
import { Shield, UserPlus, QrCode, Smartphone } from "lucide-react";

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col justify-between p-6 sm:p-12 max-w-4xl mx-auto">
      {/* Header */}
      <header className="flex justify-between items-center py-4 border-b border-[var(--separator)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0071e3] text-white flex items-center justify-center shadow-sm">
            <Shield className="w-4 h-4 stroke-[2]" />
          </div>
          <div>
            <span className="text-sm font-semibold tracking-tight">AiraPay</span>
            <span className="text-xs text-[var(--text-secondary)] ml-1.5 font-normal">
              Presensi &amp; Penggajian
            </span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <Smartphone className="w-3.5 h-3.5" />
          PWA Ready
        </span>
      </header>

      {/* Main Hero */}
      <main className="my-auto py-16 max-w-2xl mx-auto text-center">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--text-primary)] mb-3">
          Presensi Karyawan &amp; Penggajian Harian
        </h1>

        <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed mb-10 max-w-lg mx-auto">
          Catat kehadiran lewat QR dinamis dengan biometrik perangkat, pantau riwayat kerja, dan
          lihat slip gaji harian secara transparan.
        </p>

        {/* Action Cards */}
        <div className="grid sm:grid-cols-2 gap-4 text-left">
          <Link
            href="/login?role=employee"
            className="hig-card p-6 hover:border-[var(--accent)] transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div>
              <div className="w-9 h-9 rounded-lg bg-[var(--accent-tint)] text-[var(--accent)] flex items-center justify-center mb-4">
                <QrCode className="w-5 h-5 stroke-[2]" />
              </div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-1">
                Masuk Karyawan
              </h2>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Pindai QR masuk/pulang kerja, aktifkan Passkey biometrik, dan cek riwayat upah harian.
              </p>
            </div>
            <div className="text-xs font-medium text-[var(--accent)]">
              Buka Portal Karyawan
            </div>
          </Link>

          <Link
            href="/join"
            className="hig-card p-6 hover:border-[var(--accent)] transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div>
              <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-4">
                <UserPlus className="w-5 h-5 stroke-[2]" />
              </div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-1">
                Karyawan Baru (Kode Toko)
              </h2>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Gabung ke workspace perusahaan menggunakan Kode Toko atau QR undangan dari Owner.
              </p>
            </div>
            <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              Daftar dengan Kode Toko
            </div>
          </Link>
        </div>
      </main>

      {/* Footer */}
      <footer className="py-4 border-t border-[var(--separator)] flex flex-col sm:flex-row justify-between items-center text-xs text-[var(--text-secondary)] gap-2">
        <span>AiraPay Payroll &amp; Attendance</span>
        <span>Owner mengelola melalui aplikasi AiraPay Admin Desktop</span>
      </footer>
    </div>
  );
}
