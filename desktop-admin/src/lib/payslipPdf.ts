import { jsPDF } from "jspdf";
import type { PayrollSummaryItem } from "@/domain/models";

export interface PayslipMeta {
  organizationName: string;
  locationLabel?: string | null;
  periodLabel: string;
  monthStr: string;
  isFinalized: boolean;
  locale: "id" | "en";
}

function formatRupiah(amount: number): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toLocaleString("id-ID");
  return amount < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

function slugifyFileName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "karyawan";
}

function drawAiraPayVectorMark(doc: jsPDF, x: number, y: number, size: number) {
  // Crisp teal-to-blue AiraPay "A" emblem in pure PDF vector paths
  const r = size * 0.22;
  doc.setFillColor(240, 247, 255);
  doc.roundedRect(x, y, size, size, r, r, "F");

  // Left leg (teal)
  doc.setFillColor(6, 182, 212);
  doc.triangle(
    x + size * 0.5,
    y + size * 0.18,
    x + size * 0.18,
    y + size * 0.82,
    x + size * 0.36,
    y + size * 0.82,
    "F"
  );

  // Right leg (Apple blue)
  doc.setFillColor(0, 113, 227);
  doc.triangle(
    x + size * 0.5,
    y + size * 0.18,
    x + size * 0.64,
    y + size * 0.82,
    x + size * 0.82,
    y + size * 0.82,
    "F"
  );

  // Center apex bridge
  doc.setFillColor(14, 165, 233);
  doc.circle(x + size * 0.5, y + size * 0.24, size * 0.085, "F");
}

function renderPayslipPage(doc: jsPDF, item: PayrollSummaryItem, meta: PayslipMeta) {
  const isId = meta.locale === "id";
  const pageW = 210;
  const margin = 16;
  const contentW = pageW - margin * 2;
  const displayOrg = meta.locationLabel
    ? `${meta.organizationName} — ${meta.locationLabel}`
    : meta.organizationName;

  // Top brand accent strip
  doc.setFillColor(0, 113, 227);
  doc.rect(0, 0, pageW, 4, "F");

  // Header: Vector AiraPay Mark + Organization Name
  drawAiraPayVectorMark(doc, margin, 14, 13);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(29, 29, 31);
  doc.text(displayOrg, margin + 17, 19.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text("Powered by AiraPay Payroll & Attendance", margin + 17, 25);

  // Right Header: Slip Title & Status Pill
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(29, 29, 31);
  doc.text(isId ? "SLIP GAJI KARYAWAN" : "EMPLOYEE PAYSLIP", pageW - margin, 19.5, {
    align: "right",
  });

  const statusText = meta.isFinalized
    ? isId
      ? "FINAL · TERKUNCI"
      : "FINALIZED"
    : isId
    ? "LIVE PREVIEW"
    : "LIVE PREVIEW";
  const pillW = 36;
  const pillX = pageW - margin - pillW;
  if (meta.isFinalized) {
    doc.setFillColor(220, 252, 231);
    doc.setTextColor(22, 101, 52);
  } else {
    doc.setFillColor(219, 234, 254);
    doc.setTextColor(30, 64, 175);
  }
  doc.roundedRect(pillX, 22, pillW, 6.2, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text(statusText, pillX + pillW / 2, 26.1, { align: "center" });

  // Divider
  doc.setDrawColor(229, 229, 234);
  doc.setLineWidth(0.35);
  doc.line(margin, 33, pageW - margin, 33);

  // Employee & Period Metadata Card
  const cardY = 39;
  const cardH = 34;
  doc.setFillColor(245, 245, 247);
  doc.setDrawColor(229, 229, 234);
  doc.roundedRect(margin, cardY, contentW, cardH, 3, 3, "FD");

  const leftColX = margin + 6;
  const rightColX = margin + contentW / 2 + 4;

  const drawMetaRow = (x: number, y: number, label: string, value: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(110, 110, 115);
    doc.text(label, x, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(29, 29, 31);
    doc.text(value, x, y + 4.5);
  };

  drawMetaRow(leftColX, cardY + 8, isId ? "NAMA KARYAWAN" : "EMPLOYEE NAME", item.fullName);
  drawMetaRow(
    leftColX,
    cardY + 21,
    isId ? "ID KARYAWAN & KEHADIRAN" : "EMPLOYEE ID & ATTENDANCE",
    `${item.code}  ·  ${item.completedDays} ${isId ? "hari hadir" : "days"} (${formatRupiah(item.dailySalary)}/${isId ? "hari" : "day"})`
  );

  drawMetaRow(rightColX, cardY + 8, isId ? "PERIODE GAJI" : "PAYROLL PERIOD", meta.periodLabel);
  drawMetaRow(
    rightColX,
    cardY + 21,
    isId ? "REKENING TRANSFER" : "BANK ACCOUNT",
    item.bankAccount?.trim() || (isId ? "Belum diatur" : "Not configured")
  );

  // Earnings & Deductions Table
  let y = cardY + cardH + 12;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(29, 29, 31);
  doc.text(isId ? "RINCIAN PENDAPATAN & POTONGAN" : "EARNINGS & DEDUCTIONS BREAKDOWN", margin, y);
  y += 4;

  // Table header
  doc.setFillColor(29, 29, 31);
  doc.roundedRect(margin, y, contentW, 8.5, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(isId ? "KETERANGAN" : "DESCRIPTION", margin + 4, y + 5.5);
  doc.text(isId ? "KATEGORI" : "TYPE", margin + contentW * 0.62, y + 5.5);
  doc.text(isId ? "NOMINAL (IDR)" : "AMOUNT (IDR)", pageW - margin - 4, y + 5.5, { align: "right" });
  y += 11;

  interface SlipRow {
    label: string;
    sub?: string;
    category: string;
    amount: number;
    tone: "neutral" | "green" | "red" | "orange";
  }

  const rows: SlipRow[] = [
    {
      label: isId ? "Gaji Pokok Kehadiran" : "Base Attendance Earnings",
      sub: `${item.completedDays} ${isId ? "hari hadir" : "days present"} × ${formatRupiah(item.dailySalary)}`,
      category: isId ? "Pendapatan" : "Earnings",
      amount: item.grossEarnings,
      tone: "neutral",
    },
    {
      label: isId ? "Potongan Keterlambatan / Absensi" : "Attendance & Late Deductions",
      sub: isId
        ? `${item.lateArrivalCount}x terlambat · total ${item.totalLateMinutes} menit`
        : `${item.lateArrivalCount} late arrivals · ${item.totalLateMinutes} min total`,
      category: isId ? "Potongan" : "Deduction",
      amount: item.totalLateDeductions > 0 ? -item.totalLateDeductions : 0,
      tone: item.totalLateDeductions > 0 ? "red" : "neutral",
    },
  ];

  for (const adj of item.adjustments ?? []) {
    rows.push({
      label: adj.reason,
      category:
        adj.amount >= 0
          ? isId
            ? "Bonus / THR"
            : "Bonus"
          : isId
          ? "Potongan Lain"
          : "Other Deduction",
      amount: adj.amount,
      tone: adj.amount >= 0 ? "green" : "orange",
    });
  }

  rows.forEach((row, idx) => {
    const rowH = row.sub ? 13 : 9.5;
    if (idx % 2 === 1) {
      doc.setFillColor(249, 249, 251);
      doc.rect(margin, y - 3.5, contentW, rowH, "F");
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(29, 29, 31);
    doc.text(row.label, margin + 4, y + 1.5);

    if (row.sub) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(110, 110, 115);
      doc.text(row.sub, margin + 4, y + 6);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 115);
    doc.text(row.category, margin + contentW * 0.62, y + 1.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    if (row.tone === "red") doc.setTextColor(220, 38, 38);
    else if (row.tone === "green") doc.setTextColor(22, 163, 74);
    else if (row.tone === "orange") doc.setTextColor(217, 119, 6);
    else doc.setTextColor(29, 29, 31);

    const amountStr =
      row.amount > 0 && row.tone === "green"
        ? `+${formatRupiah(row.amount)}`
        : formatRupiah(row.amount);
    doc.text(amountStr, pageW - margin - 4, y + 1.5, { align: "right" });

    doc.setDrawColor(238, 238, 242);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH - 3.5, pageW - margin, y + rowH - 3.5);
    y += rowH;
  });

  // Net Take-Home Pay Summary Banner
  y += 6;
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(167, 243, 208);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, contentW, 20, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(6, 95, 70);
  doc.text(isId ? "TOTAL GAJI BERSIH (TAKE HOME PAY)" : "NET TAKE-HOME PAY", margin + 6, y + 8.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(5, 150, 105);
  doc.text(
    isId
      ? "Nominal bersih yang ditransfer ke rekening karyawan"
      : "Final net payout transferred to employee account",
    margin + 6,
    y + 14.5
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(5, 122, 85);
  doc.text(formatRupiah(item.netEarnings), pageW - margin - 6, y + 12.5, { align: "right" });

  // Signature Block
  const sigY = Math.max(y + 42, 228);
  doc.setDrawColor(200, 200, 206);
  doc.setLineWidth(0.3);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text(isId ? "Disetujui oleh (Owner / HRD)" : "Approved by (Owner / HR)", margin + 8, sigY);
  doc.line(margin + 8, sigY + 22, margin + 72, sigY + 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(29, 29, 31);
  doc.text(meta.organizationName, margin + 8, sigY + 27);

  const rightSigX = pageW - margin - 72;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text(isId ? "Diterima oleh (Karyawan)" : "Received by (Employee)", rightSigX, sigY);
  doc.line(rightSigX, sigY + 22, pageW - margin - 8, sigY + 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(29, 29, 31);
  doc.text(item.fullName, rightSigX, sigY + 27);

  // Footer
  const generatedAt = new Date().toLocaleString(isId ? "id-ID" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const refId = `SLIP-${meta.monthStr}-${item.code}`;
  doc.setDrawColor(235, 235, 240);
  doc.line(margin, 281, pageW - margin, 281);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(142, 142, 147);
  doc.text(
    `${refId}  ·  ${isId ? "Dicetak otomatis via AiraPay Admin" : "Generated via AiraPay Admin"} (${generatedAt})`,
    margin,
    286
  );
  doc.text(isId ? "DOKUMEN RAHASIA" : "CONFIDENTIAL", pageW - margin, 286, { align: "right" });
}

export function downloadEmployeePayslipPdf(item: PayrollSummaryItem, meta: PayslipMeta): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  renderPayslipPage(doc, item, meta);
  const filename = `Slip-Gaji-${slugifyFileName(item.fullName)}-${meta.monthStr}.pdf`;
  doc.save(filename);
  return filename;
}

export function downloadAllPayslipsPdf(items: PayrollSummaryItem[], meta: PayslipMeta): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  items.forEach((item, index) => {
    if (index > 0) doc.addPage("a4", "portrait");
    renderPayslipPage(doc, item, meta);
  });
  const filename = `Slip-Gaji-Semua-${meta.monthStr}.pdf`;
  doc.save(filename);
  return filename;
}
