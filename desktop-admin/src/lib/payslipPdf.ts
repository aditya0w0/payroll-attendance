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

/**
 * Strips non-WinAnsi characters (e.g. emoji, CJK, symbols outside Latin-1) so built-in
 * Helvetica PDF fonts never garble text into UTF-16BE byte runs.
 */
function sanitizePdfText(raw: string | null | undefined, fallback = ""): string {
  const cleaned = String(raw ?? "")
    .normalize("NFKD")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00b7/g, " - ")
    .replace(/\u00d7/g, "x")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString("id-ID");
  return safe < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

function slugifyFileName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "karyawan"
  );
}

function drawAiraPayVectorMark(doc: jsPDF, x: number, y: number, size: number) {
  const r = size * 0.22;
  doc.setFillColor(240, 247, 255);
  doc.roundedRect(x, y, size, size, r, r, "F");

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

  doc.setFillColor(14, 165, 233);
  doc.circle(x + size * 0.5, y + size * 0.24, size * 0.085, "F");
}

function drawFooter(
  doc: jsPDF,
  item: PayrollSummaryItem,
  meta: PayslipMeta,
  generatedAt: string,
  pageW: number,
  margin: number
) {
  const isId = meta.locale === "id";
  const refId = `SLIP-${sanitizePdfText(meta.monthStr, "PERIOD")}-${sanitizePdfText(item.code, "EMP")}`;
  doc.setDrawColor(235, 235, 240);
  doc.setLineWidth(0.25);
  doc.line(margin, 281, pageW - margin, 281);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(142, 142, 147);
  doc.text(
    `${refId}  -  ${isId ? "Dicetak otomatis via AiraPay Admin" : "Generated via AiraPay Admin"} (${generatedAt})`,
    margin,
    286
  );
  doc.text(isId ? "DOKUMEN RAHASIA" : "CONFIDENTIAL", pageW - margin, 286, { align: "right" });
}

function renderPayslipPage(doc: jsPDF, item: PayrollSummaryItem, meta: PayslipMeta) {
  const isId = meta.locale === "id";
  const pageW = 210;
  const margin = 16;
  const contentW = pageW - margin * 2;
  const maxBodyY = 266;

  const orgName = sanitizePdfText(meta.organizationName, "AiraPay Workspace");
  const locLabel = sanitizePdfText(meta.locationLabel);
  const displayOrg = locLabel ? `${orgName} - ${locLabel}` : orgName;
  const safeEmpName = sanitizePdfText(item.fullName, "Karyawan");
  const safeCode = sanitizePdfText(item.code, "EMP");
  const safeBank = sanitizePdfText(
    item.bankAccount,
    isId ? "Belum diatur" : "Not configured"
  );
  const safePeriod = sanitizePdfText(meta.periodLabel, meta.monthStr);

  const generatedAt = sanitizePdfText(
    new Date().toLocaleString(isId ? "id-ID" : "en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  );

  // Top brand accent strip
  doc.setFillColor(0, 113, 227);
  doc.rect(0, 0, pageW, 4, "F");

  // Header: Vector AiraPay Mark + Organization Name (clamped to left 104mm so it never collides with Slip Title)
  drawAiraPayVectorMark(doc, margin, 14, 13);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(29, 29, 31);
  const orgLines = doc.splitTextToSize(displayOrg, 102) as string[];
  doc.text(orgLines.slice(0, 2), margin + 17, 19);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text("Powered by AiraPay Payroll & Attendance", margin + 17, orgLines.length > 1 ? 28.5 : 24.5);

  // Right Header: Slip Title & Status Pill
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(29, 29, 31);
  doc.text(isId ? "SLIP GAJI KARYAWAN" : "EMPLOYEE PAYSLIP", pageW - margin, 19, {
    align: "right",
  });

  const statusText = meta.isFinalized
    ? isId
      ? "FINAL - TERKUNCI"
      : "FINALIZED"
    : isId
    ? "PRATINJAU"
    : "LIVE PREVIEW";
  const pillW = 38;
  const pillX = pageW - margin - pillW;
  if (meta.isFinalized) {
    doc.setFillColor(220, 252, 231);
    doc.setTextColor(22, 101, 52);
  } else {
    doc.setFillColor(219, 234, 254);
    doc.setTextColor(30, 64, 175);
  }
  doc.roundedRect(pillX, 21.5, pillW, 6.2, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  doc.text(statusText, pillX + pillW / 2, 25.6, { align: "center" });

  // Divider
  doc.setDrawColor(229, 229, 234);
  doc.setLineWidth(0.35);
  doc.line(margin, 33, pageW - margin, 33);

  // Employee & Period Metadata Card (strict half-width column clamping to prevent overlap)
  const cardY = 39;
  const cardH = 38;
  doc.setFillColor(245, 245, 247);
  doc.setDrawColor(229, 229, 234);
  doc.roundedRect(margin, cardY, contentW, cardH, 3, 3, "FD");

  const leftColX = margin + 6;
  const rightColX = margin + contentW / 2 + 4;
  const colMaxW = contentW / 2 - 12;

  const drawMetaRow = (x: number, yPos: number, label: string, value: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(110, 110, 115);
    doc.text(label, x, yPos);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(29, 29, 31);
    const wrapped = doc.splitTextToSize(value, colMaxW) as string[];
    doc.text(wrapped.slice(0, 2), x, yPos + 4.3);
  };

  drawMetaRow(leftColX, cardY + 7.5, isId ? "NAMA KARYAWAN" : "EMPLOYEE NAME", safeEmpName);
  drawMetaRow(
    leftColX,
    cardY + 22.5,
    isId ? "ID KARYAWAN & KEHADIRAN" : "EMPLOYEE ID & ATTENDANCE",
    `${safeCode} - ${item.completedDays} ${isId ? "hari" : "days"} (${formatRupiah(item.dailySalary)}/${isId ? "hr" : "d"})`
  );

  drawMetaRow(rightColX, cardY + 7.5, isId ? "PERIODE GAJI" : "PAYROLL PERIOD", safePeriod);
  drawMetaRow(rightColX, cardY + 22.5, isId ? "REKENING TRANSFER" : "BANK ACCOUNT", safeBank);

  // Earnings & Deductions Table
  let y = cardY + cardH + 11;

  const drawTableHeader = () => {
    doc.setFillColor(29, 29, 31);
    doc.roundedRect(margin, y, contentW, 8.5, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(isId ? "KETERANGAN" : "DESCRIPTION", margin + 4, y + 5.5);
    doc.text(isId ? "KATEGORI" : "TYPE", margin + contentW * 0.62, y + 5.5);
    doc.text(isId ? "NOMINAL (IDR)" : "AMOUNT (IDR)", pageW - margin - 4, y + 5.5, {
      align: "right",
    });
    y += 11;
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(29, 29, 31);
  doc.text(isId ? "RINCIAN PENDAPATAN & POTONGAN" : "EARNINGS & DEDUCTIONS BREAKDOWN", margin, y);
  y += 4;
  drawTableHeader();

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
      sub: `${item.completedDays} ${isId ? "hari hadir" : "days present"} x ${formatRupiah(item.dailySalary)}`,
      category: isId ? "Pendapatan" : "Earnings",
      amount: item.grossEarnings,
      tone: "neutral",
    },
    {
      label: isId ? "Potongan Keterlambatan / Absensi" : "Attendance & Late Deductions",
      sub: isId
        ? `${item.lateArrivalCount}x terlambat - total ${item.totalLateMinutes} menit`
        : `${item.lateArrivalCount} late arrivals - ${item.totalLateMinutes} min total`,
      category: isId ? "Potongan" : "Deduction",
      amount: item.totalLateDeductions > 0 ? -item.totalLateDeductions : 0,
      tone: item.totalLateDeductions > 0 ? "red" : "neutral",
    },
  ];

  for (const adj of item.adjustments ?? []) {
    rows.push({
      label: sanitizePdfText(adj.reason, isId ? "Penyesuaian" : "Adjustment"),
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

  const descMaxW = contentW * 0.57;

  const ensureSpace = (neededMm: number, repeatTableHeader = false) => {
    if (y + neededMm <= maxBodyY) return;
    drawFooter(doc, item, meta, generatedAt, pageW, margin);
    doc.addPage("a4", "portrait");
    doc.setFillColor(0, 113, 227);
    doc.rect(0, 0, pageW, 4, "F");
    y = 16;
    if (repeatTableHeader) {
      drawTableHeader();
    }
  };

  rows.forEach((row, idx) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    const labelLines = (doc.splitTextToSize(row.label, descMaxW) as string[]).slice(0, 3);
    const labelBlockH = labelLines.length * 4.2;
    const rowH = Math.max(9.5, labelBlockH + (row.sub ? 6.5 : 5));

    ensureSpace(rowH + 4, true);

    if (idx % 2 === 1) {
      doc.setFillColor(249, 249, 251);
      doc.rect(margin, y - 3.5, contentW, rowH, "F");
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(29, 29, 31);
    doc.text(labelLines, margin + 4, y + 1.3);

    if (row.sub) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.6);
      doc.setTextColor(110, 110, 115);
      doc.text(row.sub, margin + 4, y + labelBlockH + 1.8);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.4);
    doc.setTextColor(110, 110, 115);
    doc.text(row.category, margin + contentW * 0.62, y + 1.3);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    if (row.tone === "red") doc.setTextColor(220, 38, 38);
    else if (row.tone === "green") doc.setTextColor(22, 163, 74);
    else if (row.tone === "orange") doc.setTextColor(217, 119, 6);
    else doc.setTextColor(29, 29, 31);

    const amountStr =
      row.amount > 0 && row.tone === "green"
        ? `+${formatRupiah(row.amount)}`
        : formatRupiah(row.amount);
    doc.text(amountStr, pageW - margin - 4, y + 1.3, { align: "right" });

    doc.setDrawColor(238, 238, 242);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH - 3.5, pageW - margin, y + rowH - 3.5);
    y += rowH;
  });

  // Net Take-Home Pay Summary Banner (ensure room for banner + signature block without colliding with footer)
  const rawUnfloored =
    (item.grossEarnings ?? 0) -
    (item.totalLateDeductions ?? 0) +
    (item.adjustmentsTotal ?? 0);
  const wasFlooredToZero = rawUnfloored < 0 && item.netEarnings === 0;

  ensureSpace(64, false);
  y += 6;

  if (item.netEarnings > 0) {
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(167, 243, 208);
  } else {
    doc.setFillColor(245, 245, 247);
    doc.setDrawColor(212, 212, 216);
  }
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, contentW, 21, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(item.netEarnings > 0 ? 6 : 63, item.netEarnings > 0 ? 95 : 63, item.netEarnings > 0 ? 70 : 70);
  doc.text(isId ? "TOTAL GAJI BERSIH (TAKE HOME PAY)" : "NET TAKE-HOME PAY", margin + 6, y + 8.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  doc.setTextColor(item.netEarnings > 0 ? 5 : 110, item.netEarnings > 0 ? 150 : 110, item.netEarnings > 0 ? 105 : 115);
  const subNote = wasFlooredToZero
    ? isId
      ? "Dibatasi minimum Rp 0 (total potongan melebihi pendapatan periode ini)"
      : "Floored at Rp 0 (deductions exceed earnings for this period)"
    : isId
    ? "Nominal bersih yang ditransfer ke rekening karyawan"
    : "Final net payout transferred to employee account";
  doc.text(subNote, margin + 6, y + 14.8);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15.5);
  doc.setTextColor(item.netEarnings > 0 ? 5 : 29, item.netEarnings > 0 ? 122 : 29, item.netEarnings > 0 ? 85 : 31);
  doc.text(formatRupiah(item.netEarnings), pageW - margin - 6, y + 12.8, { align: "right" });

  // Signature Block (guaranteed to stay above footer y = 281)
  const sigY = Math.min(Math.max(y + 32, 226), 244);
  doc.setDrawColor(200, 200, 206);
  doc.setLineWidth(0.3);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text(isId ? "Disetujui oleh (Owner / HRD)" : "Approved by (Owner / HR)", margin + 8, sigY);
  doc.line(margin + 8, sigY + 21, margin + 72, sigY + 21);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.8);
  doc.setTextColor(29, 29, 31);
  const sigOrgLines = (doc.splitTextToSize(orgName, 64) as string[]).slice(0, 1);
  doc.text(sigOrgLines, margin + 8, sigY + 26);

  const rightSigX = pageW - margin - 72;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 115);
  doc.text(isId ? "Diterima oleh (Karyawan)" : "Received by (Employee)", rightSigX, sigY);
  doc.line(rightSigX, sigY + 21, pageW - margin - 8, sigY + 21);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.8);
  doc.setTextColor(29, 29, 31);
  const sigEmpLines = (doc.splitTextToSize(safeEmpName, 64) as string[]).slice(0, 1);
  doc.text(sigEmpLines, rightSigX, sigY + 26);

  drawFooter(doc, item, meta, generatedAt, pageW, margin);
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
