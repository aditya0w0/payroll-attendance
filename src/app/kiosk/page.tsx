import { Suspense } from "react";
import type { Metadata } from "next";
import { KioskDisplayClient } from "./KioskDisplayClient";

export const metadata: Metadata = {
  title: "AiraPay QR Kiosk · Live Display",
  description: "Layar QR presensi dinamis khusus tablet, monitor, dan TV kantor.",
};

export default function KioskDisplayPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0a0a0c] text-white flex items-center justify-center">
          <span className="text-sm text-white/60">Memuat AiraPay QR Kiosk...</span>
        </div>
      }
    >
      <KioskDisplayClient />
    </Suspense>
  );
}
