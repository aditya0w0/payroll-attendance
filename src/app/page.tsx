const RELEASES_URL = "https://github.com/aditya0w0/airapay-releases/releases";

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col justify-between p-6 sm:p-12 max-w-3xl mx-auto">
      <header className="flex justify-between items-center py-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0071e3] text-white flex items-center justify-center font-bold text-sm">
            A
          </div>
          <span className="text-sm font-semibold tracking-tight">AiraPay</span>
        </div>
        <span className="text-xs text-slate-500">API Online</span>
      </header>

      <main className="my-auto py-16 text-center">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3">
          Presensi Native &amp; Penggajian Harian
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed mb-10 max-w-lg mx-auto">
          AiraPay beroperasi penuh secara native melalui aplikasi Admin Desktop (macOS &amp; Windows)
          dan aplikasi Karyawan Android untuk presisi GNSS, Wi-Fi BSSID hardware, dan Passkey.
        </p>

        <div className="grid sm:grid-cols-2 gap-4 text-left">
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 hover:border-[#0071e3] transition-colors flex flex-col justify-between gap-4"
          >
            <div>
              <h2 className="text-sm font-semibold mb-1">AiraPay Admin Desktop</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Kiosk QR dinamis, geofence satelit, manajemen shift, dan finalisasi payroll (macOS &amp; Windows).
              </p>
            </div>
            <span className="text-xs font-medium text-[#0071e3]">Unduh Installer Desktop →</span>
          </a>

          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 hover:border-emerald-500 transition-colors flex flex-col justify-between gap-4"
          >
            <div>
              <h2 className="text-sm font-semibold mb-1">AiraPay Employee (Android)</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Scan QR cepat, GNSS live precision, verifikasi BSSID Wi-Fi native, dan slip gaji harian.
              </p>
            </div>
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              Unduh APK Android →
            </span>
          </a>
        </div>
      </main>

      <footer className="py-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-center text-xs text-slate-500 gap-2">
        <span>AiraPay Platform</span>
        <span>Native-First Architecture</span>
      </footer>
    </div>
  );
}
