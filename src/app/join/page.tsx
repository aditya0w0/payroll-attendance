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
      <header className="flex justify-between items-center py-4 border-b border-black/10 dark:border-white/15">
        <Link href="/" className="flex items-center gap-2.5 min-h-[44px]">
          <div className="w-8 h-8 rounded-lg bg-[#0062c4] text-white flex items-center justify-center font-bold text-sm">
            A
          </div>
          <span className="text-sm font-semibold tracking-tight">AiraPay</span>
        </Link>
        <span className="text-xs text-[#59595e] dark:text-[#aeaeb2]">Undangan Karyawan</span>
      </header>

      <main className="my-auto py-10 space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Gabung ke Toko AiraPay
          </h1>
          <p className="text-sm text-[#59595e] dark:text-[#aeaeb2] leading-relaxed">
            Pendaftaran dan presensi karyawan dilakukan langsung melalui aplikasi native{" "}
            <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">AiraPay Employee (Android)</strong>{" "}
            untuk presisi GPS &amp; Wi-Fi BSSID perangkat.
          </p>
        </div>

        {rawCode ? (
          <div className="rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1c1c1e] p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-[#59595e] dark:text-[#aeaeb2] font-medium">
                Kode Gabung Toko
              </div>
              <div className="text-xl font-bold font-mono tracking-wider text-[#0062c4] dark:text-[#409cff] mt-0.5 truncate">
                {rawCode}
              </div>
            </div>
            <CopyJoinCodeButton code={rawCode} />
          </div>
        ) : null}

        <div className="rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1c1c1e] p-5 space-y-3 text-sm text-[#59595e] dark:text-[#aeaeb2]">
          <h2 className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Langkah Bergabung</h2>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm">
            <li>Unduh dan pasang aplikasi <strong>AiraPay Employee (Android)</strong> di bawah ini.</li>
            <li>Buka aplikasi lalu masukkan kode gabung toko di atas (atau pindai QR dari Admin).</li>
            <li>Isi nama lengkap Anda, lalu perangkat langsung terikat otomatis tanpa password.</li>
          </ol>
        </div>

        <a
          href={RELEASES_URL}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center w-full min-h-[48px] py-3 px-5 rounded-xl bg-[#0062c4] hover:bg-[#0052a3] text-white text-sm font-semibold transition-colors"
        >
          Unduh APK AiraPay Employee (Android)
        </a>
      </main>

      <footer className="py-4 border-t border-black/10 dark:border-white/15 flex justify-between items-center text-xs text-[#59595e] dark:text-[#aeaeb2]">
        <span>AiraPay</span>
        <Link href="/" className="min-h-[44px] inline-flex items-center hover:underline">
          Beranda
        </Link>
      </footer>
    </div>
  );
}
