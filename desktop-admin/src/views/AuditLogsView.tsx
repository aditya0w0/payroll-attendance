import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, RefreshCw, Search, ShieldCheck } from "lucide-react";
import type { AuditHealthResponse, AuditLogItem } from "@/domain/models";
import { auditService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatDateTime } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge, type BadgeTone } from "@/components/hig/Badge";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";

interface HumanizedEvent {
  label: string;
  tone: BadgeTone;
  description: string;
}

function humanizeRole(role: string, isId: boolean): string {
  const upper = role.toUpperCase();
  if (upper === "OWNER") return isId ? "Pemilik" : "Owner";
  if (upper === "MANAGER") return isId ? "Manajer" : "Manager";
  if (upper === "EMPLOYEE") return isId ? "Karyawan" : "Employee";
  if (upper === "SYSTEM") return isId ? "Sistem" : "System";
  return role;
}

function humanizeAuditEvent(log: AuditLogItem, isId: boolean): HumanizedEvent {
  const action = log.action.toUpperCase();
  const rawReason = (log.reason || "").trim();

  if (
    action.includes("FAKE_GPS") ||
    action.includes("MOCK_LOCATION") ||
    action.includes("GPS_SPOOFING")
  ) {
    return {
      label: isId ? "Fake GPS Diblokir" : "Fake GPS Blocked",
      tone: "red",
      description:
        rawReason ||
        (isId
          ? "Percobaan absensi dengan lokasi palsu diblokir otomatis."
          : "Attendance attempt with spoofed GPS location was blocked."),
    };
  }

  if (action.includes("BUDDY_PUNCH")) {
    return {
      label: isId ? "Titip Absen Diblokir" : "Buddy Punch Blocked",
      tone: "red",
      description:
        rawReason ||
        (isId
          ? "Percobaan scan memakai HP yang terdaftar pada akun karyawan lain."
          : "Scan attempt from a device already bound to another employee."),
    };
  }

  if (action.startsWith("CHEATING_ALERT_")) {
    return {
      label: isId ? "Peringatan Keamanan" : "Security Alert",
      tone: "red",
      description:
        rawReason ||
        (isId
          ? "Aktivitas mencurigakan terdeteksi saat verifikasi absensi."
          : "Suspicious activity detected during attendance verification."),
    };
  }

  if (action.includes("AUTH0_GOOGLE_LOGIN") || action === "AUTH_LOGIN") {
    return {
      label: isId ? "Login Admin" : "Admin Sign-In",
      tone: "blue",
      description: isId
        ? "Masuk menggunakan akun Google di Zulkan Desktop."
        : "Signed in with Google on Zulkan Desktop.",
    };
  }

  if (action.includes("AUTH_LOGOUT")) {
    return {
      label: isId ? "Keluar Akun" : "Signed Out",
      tone: "neutral",
      description: isId ? "Sesi akun ditutup dengan aman." : "Account session signed out safely.",
    };
  }

  if (action.includes("OWNER_LICENSE_ACTIVATED")) {
    return {
      label: isId ? "Lisensi Diaktifkan" : "License Activated",
      tone: "green",
      description:
        rawReason ||
        (isId
          ? "Workspace bisnis baru diaktifkan dengan kode lisensi Zulkan."
          : "New business workspace activated with a Zulkan license code."),
    };
  }

  if (action.includes("ORGANIZATION_UPDATED")) {
    return {
      label: isId ? "Workspace Diperbarui" : "Workspace Updated",
      tone: "green",
      description: isId
        ? "Nama bisnis atau kode gabung toko diperbarui."
        : "Business workspace name or store join code updated.",
    };
  }

  if (action.includes("PAYROLL_ADJUSTMENT")) {
    const isRemove = action.includes("REMOVED");
    return {
      label: isRemove
        ? isId
          ? "Penyesuaian Dihapus"
          : "Adjustment Removed"
        : isId
        ? "Bonus / Potongan"
        : "Payroll Adjustment",
      tone: isRemove ? "neutral" : "blue",
      description:
        rawReason ||
        (isId
          ? "Bonus atau potongan tambahan karyawan diperbarui."
          : "Employee bonus or deduction adjustment updated."),
    };
  }

  if (action.includes("EMPLOYEE_SELF_REGISTERED")) {
    return {
      label: isId ? "Karyawan Bergabung" : "Employee Joined",
      tone: "green",
      description:
        rawReason ||
        (isId
          ? "Karyawan baru mendaftar melalui kode gabung toko."
          : "New employee joined using the store join code."),
    };
  }

  if (action.includes("OFFICE_CONFIG")) {
    return {
      label: isId ? "Lokasi Diperbarui" : "Location Updated",
      tone: "green",
      description: isId
        ? "Pengaturan lokasi geofence dan Wi-Fi toko diperbarui."
        : "Store geofence location and Wi-Fi verification updated.",
    };
  }

  if (action.includes("DEDUCTION_POLICY")) {
    return {
      label: isId ? "Aturan Diperbarui" : "Policy Updated",
      tone: "green",
      description: isId
        ? "Aturan potongan keterlambatan dan toleransi diperbarui."
        : "Attendance deduction policy and grace period updated.",
    };
  }

  if (action.includes("SHIFT_")) {
    const isDelete = action.includes("DELETE");
    const isCreate = action.includes("CREATE");
    return {
      label: isDelete
        ? isId
          ? "Shift Dihapus"
          : "Shift Removed"
        : isCreate
        ? isId
          ? "Shift Ditambahkan"
          : "Shift Added"
        : isId
        ? "Jadwal Diperbarui"
        : "Schedule Updated",
      tone: isDelete ? "red" : "green",
      description: isDelete
        ? isId
          ? "Jadwal shift kerja dihapus."
          : "Work shift schedule removed."
        : isCreate
        ? isId
          ? "Jadwal shift kerja baru ditambahkan."
          : "New work shift schedule created."
        : isId
        ? "Jadwal jam kerja shift diperbarui."
        : "Work shift schedule updated.",
    };
  }

  if (action.includes("OUTBOX_FLUSH")) {
    return {
      label: isId ? "Log Tersinkron" : "Logs Synced",
      tone: "neutral",
      description: isId
        ? "Catatan keamanan berhasil disinkronkan ke arsip terenkripsi."
        : "Security records synced to the encrypted archive.",
    };
  }

  if (action.includes("PAYROLL") && action.includes("FINALIZ")) {
    return {
      label: isId ? "Payroll Final" : "Payroll Finalized",
      tone: "blue",
      description:
        rawReason ||
        (isId
          ? "Periode penggajian bulanan dikunci secara permanen."
          : "Monthly payroll period finalized and locked."),
    };
  }

  if (action.includes("ATTENDANCE") && action.includes("CORRECT")) {
    return {
      label: isId ? "Koreksi Absensi" : "Attendance Corrected",
      tone: "orange",
      description:
        rawReason ||
        (isId
          ? "Catatan jam masuk atau pulang karyawan diperbarui."
          : "Employee attendance timestamp adjusted by Owner."),
    };
  }

  if (
    action.includes("DEVICE_UNLOCK") ||
    action.includes("DEVICE_RESET") ||
    (action.includes("DEVICE") && action.includes("RESET"))
  ) {
    return {
      label: isId ? "Ganti Perangkat" : "Device Reset",
      tone: "orange",
      description:
        rawReason ||
        (isId
          ? "Ikatan perangkat karyawan diatur ulang."
          : "Employee device binding was reset."),
    };
  }

  if (action.includes("DEVICE_REVOK")) {
    return {
      label: isId ? "Perangkat Dicabut" : "Device Revoked",
      tone: "red",
      description:
        rawReason ||
        (isId
          ? "Akses perangkat karyawan dicabut oleh Pemilik."
          : "Employee device access was revoked by Owner."),
    };
  }

  if (action.includes("EMPLOYEE_DELET") || action.includes("EMPLOYEE_REMOV")) {
    return {
      label: isId ? "Karyawan Dihapus" : "Employee Deleted",
      tone: "red",
      description:
        rawReason ||
        (isId
          ? "Data karyawan dihapus oleh Pemilik."
          : "Employee record was deleted by Owner."),
    };
  }

  if (action.includes("EMPLOYEE_")) {
    return {
      label: action.includes("CREATE")
        ? isId
          ? "Karyawan Baru"
          : "Employee Added"
        : isId
        ? "Data Karyawan"
        : "Employee Updated",
      tone: "blue",
      description:
        rawReason ||
        (isId
          ? "Profil atau gaji karyawan diperbarui."
          : "Employee profile or salary settings updated."),
    };
  }

  // Fallback: clean human-readable sentence without technical prefixes
  const prettyLabel = action
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return {
    label: prettyLabel,
    tone: "neutral",
    description: rawReason || prettyLabel,
  };
}

export function AuditLogsView({ refreshSignal }: { refreshSignal: number }) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [health, setHealth] = useState<AuditHealthResponse | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState<"" | "CHEATING_ALERTS">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadSeqRef = useRef(0);

  const loadHealth = useCallback(async () => {
    try {
      const healthData = await auditService.getHealth();
      setHealth(healthData);
    } catch {
      // Non-blocking health telemetry
    }
  }, []);

  const load = useCallback(async () => {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const logList = await auditService.list({
        action: category || undefined,
        query: debouncedQuery || undefined,
        limit: 100,
      });
      if (reqId !== loadSeqRef.current) return;
      setLogs(logList);
    } catch (err) {
      if (reqId !== loadSeqRef.current) return;
      setError(DomainError.fromUnknown(err).message);
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [category, debouncedQuery]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  // Only check cryptographic chain health on initial mount & explicit refresh (NOT on every search keystroke)
  useEffect(() => {
    void loadHealth();
  }, [loadHealth, refreshSignal]);

  const handleFlush = async () => {
    try {
      await auditService.flushOutbox();
      showToast(isId ? "Catatan keamanan berhasil disinkronkan." : "Security logs synced.", "success");
      await Promise.all([load(), loadHealth()]);
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    }
  };

  const handleExportSigned = async () => {
    try {
      const payload = await auditService.exportSigned();
      const rawNdjson = typeof payload?.raw === "string" ? payload.raw : null;
      const content = rawNdjson ?? JSON.stringify(payload, null, 2);
      const blob = new Blob([content], {
        type: rawNdjson ? "application/x-ndjson" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const jakartaDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      a.download = `airapay-audit-signed-${jakartaDate}.${rawNdjson ? "jsonl" : "json"}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        isId ? "Bukti audit tertanda berhasil diunduh." : "Signed audit archive exported.",
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    }
  };

  const chainBroken = health?.chainValid === false;
  const isHealthy = health ? health.healthy : true;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            size="sm"
            value={category}
            onChange={setCategory}
            options={[
              { value: "", label: isId ? "Semua Aktivitas" : t.audit.filterAll },
              {
                value: "CHEATING_ALERTS",
                label: isId ? "Peringatan Curang" : t.audit.filterCheating,
              },
            ]}
          />
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              className="hig-input pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.audit.searchPlaceholder}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${
              chainBroken ? "text-danger" : isHealthy ? "text-success" : "text-warning"
            }`}
          >
            {isHealthy ? (
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {chainBroken
                ? isId
                  ? "Peringatan: integritas rantai audit terganggu"
                  : "Warning: audit chain integrity mismatch"
                : isHealthy
                ? isId
                  ? "Semua log terenkripsi & tersinkron"
                  : "All logs encrypted & synced"
                : isId
                ? `${health?.pendingOutboxCount ?? 1} log menunggu sinkronisasi`
                : `${health?.pendingOutboxCount ?? 1} logs pending sync`}
            </span>
          </div>

          {!isHealthy && (
            <Button size="sm" variant="secondary" onClick={handleFlush}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.audit.flushOutbox}</span>
            </Button>
          )}

          <Button size="sm" variant="secondary" onClick={handleExportSigned}>
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? "Ekspor Bukti Audit" : t.audit.exportSigned}</span>
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      <Card padding="none">
        {loading && logs.length === 0 ? (
          <EmptyState title={t.app.loading} />
        ) : logs.length === 0 ? (
          <EmptyState title={t.app.noData} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{isId ? "Waktu" : t.audit.timestamp}</TableHead>
                <TableHead>{isId ? "Aktor" : t.audit.actor}</TableHead>
                <TableHead>{isId ? "Peristiwa" : t.audit.action}</TableHead>
                <TableHead>{isId ? "Keterangan" : "Details"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.map((log) => {
                const evt = humanizeAuditEvent(log, isId);
                return (
                  <TableRow key={log.id}>
                    <TableCell className="tabular-nums whitespace-nowrap text-[12px] text-muted">
                      {formatDateTime(log.timestamp, locale)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="font-semibold text-ink">{log.actorName}</div>
                      <div className="text-[11.5px] text-muted">
                        {humanizeRole(log.actorRole, isId)}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge tone={evt.tone}>{evt.label}</Badge>
                    </TableCell>
                    <TableCell>{evt.description}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
