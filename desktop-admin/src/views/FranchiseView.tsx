import { useCallback, useEffect, useState } from "react";
import { Network, Plus, RefreshCw } from "lucide-react";
import { Card } from "@/components/hig/Card";
import { Button } from "@/components/hig/Button";
import { Badge } from "@/components/hig/Badge";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { Field, Input } from "@/components/hig/Field";
import { Sheet } from "@/components/hig/Sheet";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { franchiseService } from "@/services";
import type {
  FranchiseJoinedItem,
  FranchiseNetworkItem,
  FranchiseReportResponse,
} from "@/domain/models";

export function FranchiseView({ refreshSignal }: { refreshSignal: number }) {
  const { locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [ownedNetworks, setOwnedNetworks] = useState<FranchiseNetworkItem[]>([]);
  const [joinedMemberships, setJoinedMemberships] = useState<FranchiseJoinedItem[]>([]);
  const [report, setReport] = useState<FranchiseReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [netName, setNetName] = useState("");
  const [netDesc, setNetDesc] = useState("");
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await franchiseService.list();
      setOwnedNetworks(data.ownedNetworks);
      setJoinedMemberships(data.joinedMemberships);
      if (data.ownedNetworks.length > 0) {
        const rep = await franchiseService.getReport(data.ownedNetworks[0].id).catch(() => null);
        setReport(rep);
      } else {
        setReport(null);
      }
    } catch (err: any) {
      setError(err?.message || (isId ? "Gagal memuat franchise." : "Failed to load franchise."));
    } finally {
      setLoading(false);
    }
  }, [isId]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await franchiseService.create({
        name: netName.trim(),
        description: netDesc.trim() || undefined,
      });
      setCreateOpen(false);
      setNetName("");
      setNetDesc("");
      showToast(isId ? "Jaringan dibuat" : "Network created", "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Failed to create network", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await franchiseService.join({
        code: joinCode.trim().toUpperCase(),
        shareAggregateMetrics: true,
      });
      setJoinOpen(false);
      setJoinCode("");
      showToast(isId ? "Bergabung ke jaringan" : "Joined network", "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Failed to join network", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConsent = async (m: FranchiseJoinedItem) => {
    try {
      await franchiseService.updateMembership(m.id, {
        shareAggregateMetrics: !m.shareAggregateMetrics,
      });
      showToast(isId ? "Preferensi berbagi diperbarui" : "Sharing updated", "info");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Update failed", "error");
    }
  };

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="flex items-center justify-between gap-3">
        <Badge tone="neutral">{isId ? "Agregat Only · Tanpa PII/Gaji" : "Aggregate Only · No PII/Salary"}</Badge>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {isId ? "Muat Ulang" : "Refresh"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setJoinOpen(true)}>
            {isId ? "Gabung Jaringan" : "Join Network"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            {isId ? "Buat Jaringan" : "Create Network"}
          </Button>
        </div>
      </div>

      {report && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card padding="sm">
              <p className="text-[11px] font-medium uppercase text-muted">{isId ? "Outlet" : "Outlets"}</p>
              <p className="text-[20px] font-semibold tabular-nums mt-1">
                {report.summary.consentedOutlets}
                <span className="text-[13px] text-muted font-normal">
                  {" "}/ {report.summary.totalOutlets}
                </span>
              </p>
            </Card>
            <Card padding="sm">
              <p className="text-[11px] font-medium uppercase text-muted">{isId ? "Total Staf" : "Headcount"}</p>
              <p className="text-[20px] font-semibold tabular-nums mt-1">{report.summary.totalHeadcount}</p>
            </Card>
            <Card padding="sm">
              <p className="text-[11px] font-medium uppercase text-muted">{isId ? "Hadir Hari Ini" : "Present Today"}</p>
              <p className="text-[20px] font-semibold tabular-nums mt-1">{report.summary.totalPresentToday}</p>
            </Card>
            <Card padding="sm">
              <p className="text-[11px] font-medium uppercase text-muted">{isId ? "Rata-rata Hadir" : "Avg Rate"}</p>
              <p className="text-[20px] font-semibold tabular-nums mt-1">
                {report.summary.averageAttendanceRatePercent}%
              </p>
            </Card>
          </div>

          <Card padding="none" className="overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between">
              <span className="text-[13.5px] font-semibold">{report.network.name}</span>
              <code className="font-mono text-[12px] text-accent">{report.network.code}</code>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-surface-alt border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <tr>
                    <th className="text-left px-4 py-2.5">Outlet</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Cabang" : "Branches"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Staf" : "Headcount"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Hadir" : "Present"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Telat" : "Late"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Rate" : "Rate"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {report.outlets.map((o) => (
                    <tr key={o.organizationId}>
                      <td className="px-4 py-3 font-medium">
                        {o.name}
                        {o.locationLabel && (
                          <span className="text-muted font-normal"> · {o.locationLabel}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{o.activeBranches}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{o.activeHeadcount}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{o.presentToday}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{o.lateToday}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold">
                        {o.attendanceRatePercent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {joinedMemberships.length > 0 && (
        <Card padding="none" className="overflow-hidden">
          <div className="px-4 py-3 border-b border-line text-[13.5px] font-semibold">
            {isId ? "Keanggotaan Jaringan" : "Joined Networks"}
          </div>
          <div className="divide-y divide-separator">
            {joinedMemberships.map((m) => (
              <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium">{m.networkName}</div>
                  <div className="font-mono text-[11.5px] text-muted">{m.networkCode}</div>
                </div>
                <Button
                  size="sm"
                  variant={m.shareAggregateMetrics ? "primary" : "secondary"}
                  onClick={() => handleToggleConsent(m)}
                >
                  {m.shareAggregateMetrics
                    ? (isId ? "Berbagi Aktif" : "Sharing On")
                    : (isId ? "Berbagi Nonaktif" : "Sharing Off")}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {ownedNetworks.length === 0 && joinedMemberships.length === 0 && !loading && (
        <Card>
          <EmptyState
            icon={<Network className="w-5 h-5" />}
            title={isId ? "Belum terhubung ke franchise" : "Not in any franchise network"}
          />
        </Card>
      )}

      <Sheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={isId ? "Buat Jaringan Franchise" : "Create Franchise Network"}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label={isId ? "Nama Jaringan" : "Network Name"}>
            <Input value={netName} onChange={(e) => setNetName(e.target.value)} placeholder="Kopi Senja Group" required />
          </Field>
          <Field label={isId ? "Deskripsi (opsional)" : "Description (optional)"}>
            <Input value={netDesc} onChange={(e) => setNetDesc(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {isId ? "Buat" : "Create"}
            </Button>
          </div>
        </form>
      </Sheet>

      <Sheet
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title={isId ? "Gabung Jaringan" : "Join Franchise Network"}
      >
        <form onSubmit={handleJoin} className="space-y-4">
          <Field label={isId ? "Kode Jaringan" : "Network Code"}>
            <Input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="FRN-XXXXX-XXXXXX"
              className="font-mono uppercase"
              required
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setJoinOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {isId ? "Gabung" : "Join"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
