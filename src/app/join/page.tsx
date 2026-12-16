import Link from "next/link";
import { CopyJoinCodeButton } from "./CopyJoinCodeButton";

const RELEASES_URL = "https://github.com/aditya0w0/airapay-releases/releases";

export default async function JoinHandoffPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const params = await searchParams;
  const rawCode = (params.code || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 32);

  return (
    <div className="min-h-screen flex flex-col justify-between p-6 sm:p-12 max-w-xl mx-auto">
      <header className="flex justify-between items-center py-4 border-b border-slate-200 dark:border-slate-800">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0071e3] text-white flex items-center justify-center font-bold text-sm">
            A
          </div>
          <span className="text-sm font-semibold tracking-tight">AiraPay</span>
        </Link>
        <span className="text-xs text-slate-500">Undangan Karyawan</span>
      </header>

      <main className="my-auto py-12 space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Gabung ke Toko AiraPay
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Pendaftaran dan presensi karyawan dilakukan langsung melalui aplikasi native{" "}
            <strong className="text-slate-900 dark:text-slate-100">AiraPay Employee (Android)</strong>{" "}
            untuk presisi GPS &amp; Wi-Fi BSSID perangkat.
          </p>
        </div>

        {rawCode ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 flex items-center justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 font-medium">
                Kode Gabung Toko
              </div>
              <div className="text-xl font-bold font-mono tracking-wider text-[#0071e3] mt-0.5">
                {rawCode}
              </div>
            </div>
            <CopyJoinCodeButton code={rawCode} />
          </div>
        ) : null}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3 text-sm text-slate-600 dark:text-slate-400">
          <div className="font-semibold text-slate-900 dark:text-slate-100">Langkah Bergabung:</div>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm">
            <li>Unduh dan pasang aplikasi <strong>AiraPay Employee (Android)</strong> di bawah ini.</li>
            <li>Buka aplikasi lalu masukkan kode gabung toko di atas (atau pindai QR dari Admin).</li>
            <li>Isi nama lengkap Anda — perangkat langsung terikat otomatis tanpa password.</li>
          </ol>
        </div>

        <a
          href={RELEASES_URL}
          target="_blank"
          rel="noreferrer"
          className="block w-full text-center py-3.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
        >
          Unduh APK AiraPay Employee (Android) →
        </a>
      </main>

      <footer className="py-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-xs text-slate-500">
        <span>AiraPay Platform</span>
        <Link href="/" className="hover:underline">
          Beranda
        </Link>
      </footer>
    </div>
  );
}
