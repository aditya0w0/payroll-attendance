const RELEASES_URL = "https://github.com/aditya0w0/airapay-releases/releases";

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col justify-between p-6 sm:p-12 max-w-3xl mx-auto">
      <header className="flex justify-between items-center py-4 border-b border-black/10 dark:border-white/15">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0062c4] text-white flex items-center justify-center font-bold text-sm">
            A
          </div>
          <span className="text-sm font-semibold tracking-tight">AiraPay</span>
        </div>
        <span className="text-xs text-[#59595e] dark:text-[#aeaeb2]">Unduhan Aplikasi</span>
      </header>

      <main className="my-auto py-12 sm:py-16 space-y-8">
        <div className="text-center max-w-xl mx-auto">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3">
            Presensi Native &amp; Penggajian Harian
          </h1>
          <p className="text-sm sm:text-base text-[#59595e] dark:text-[#aeaeb2] leading-relaxed">
            AiraPay dijalankan melalui aplikasi Admin Desktop (macOS &amp; Windows) dan aplikasi
            Karyawan Android untuk presisi GNSS, verifikasi Wi-Fi BSSID, dan Passkey perangkat.
          </p>
        </div>

        <div className="space-y-4">
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="block rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1c1c1e] p-6 hover:border-[#0062c4] dark:hover:border-[#409cff] transition-colors"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold">AiraPay Admin Desktop</h2>
                <p className="text-xs sm:text-sm text-[#59595e] dark:text-[#aeaeb2] leading-relaxed max-w-md">
                  Kiosk QR dinamis, geofence satelit, manajemen shift, dan finalisasi payroll untuk macOS dan Windows.
                </p>
              </div>
              <span className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-[#0062c4] text-white text-xs font-semibold whitespace-nowrap shrink-0">
                Unduh Installer Desktop
              </span>
            </div>
          </a>

          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="block rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1c1c1e] p-6 hover:border-[#167934] dark:hover:border-[#30d158] transition-colors"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold">AiraPay Employee (Android)</h2>
                <p className="text-xs sm:text-sm text-[#59595e] dark:text-[#aeaeb2] leading-relaxed max-w-md">
                  Pemindaian QR cepat, GNSS presisi tinggi, verifikasi BSSID Wi-Fi native, dan riwayat gaji harian.
                </p>
              </div>
              <span className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl border border-[#8e8e93] dark:border-[#6e6e73] text-[#1d1d1f] dark:text-[#f5f5f7] text-xs font-semibold whitespace-nowrap shrink-0">
                Unduh APK Android
              </span>
            </div>
          </a>
        </div>
      </main>

      <footer className="py-4 border-t border-black/10 dark:border-white/15 flex flex-col sm:flex-row justify-between items-center text-xs text-[#59595e] dark:text-[#aeaeb2] gap-2">
        <span>AiraPay</span>
        <span>macOS · Windows · Android</span>
      </footer>
    </div>
  );
}
