import { useCallback, useEffect, useState } from "react";
import {
  Ban,
  Building2,
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Card } from "@/components/hig/Card";
import { Button } from "@/components/hig/Button";
import { Badge } from "@/components/hig/Badge";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { Field, Input, Select } from "@/components/hig/Field";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { partnerLicenseService } from "@/services";
import type {
  AdminAccessInfo,
  PartnerLicenseSummary,
  SubTenantSummary,
  TenantLicenseKeyItem,
} from "@/domain/models";

function statusTone(status: string): "green" | "orange" | "red" | "blue" | "neutral" {
  switch (status) {
    case "ACTIVE":
    case "AVAILABLE":
      return "green";
    case "REDEEMED":
      return "blue";
    case "SUSPENDED":
    case "EXPIRED":
      return "orange";
    case "REVOKED":
      return "red";
    default:
      return "neutral";
  }
}

export function LicenseKeysView({
  access,
  onAccessChanged,
  refreshSignal,
}: {
  access: AdminAccessInfo | null;
  onAccessChanged?: () => void;
  refreshSignal: number;
}) {
  const { locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const isPlatformOwner = Boolean(access?.isPlatformOwner);
  const canIssue =
    Boolean(access?.isOwner) &&
    (isPlatformOwner || (access?.tenantType === "PARTNER" && access?.partnerStatus === "ACTIVE"));

  const [tab, setTab] = useState<"keys" | "tenants">("keys");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partnerLicense, setPartnerLicense] = useState<PartnerLicenseSummary | null>(null);
  const [keys, setKeys] = useState<TenantLicenseKeyItem[]>([]);
  const [subTenants, setSubTenants] = useState<SubTenantSummary[]>([]);

  // Generate Key Sheet state
  const [genOpen, setGenOpen] = useState(false);
  const [genTargetType, setGenTargetType] = useState<"STANDARD" | "PARTNER" | "PLATFORM_OWNER">("STANDARD");
  const [genLabel, setGenLabel] = useState("");
  const [genPlan, setGenPlan] = useState<"STARTER" | "STANDARD" | "PRO" | "ENTERPRISE">("STANDARD");
  const [genSeats, setGenSeats] = useState("25");
  const [genPartnerMaxTenants, setGenPartnerMaxTenants] = useState("10");
  const [genPartnerMaxSeats, setGenPartnerMaxSeats] = useState("250");
  const [genDuration, setGenDuration] = useState("365");
  const [genExpiry, setGenExpiry] = useState("90");
  const [generating, setGenerating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Direct Provision Sub-tenant Sheet state
  const [provOpen, setProvOpen] = useState(false);
  const [provKey, setProvKey] = useState("");
  const [provBusiness, setProvBusiness] = useState("");
  const [provEmail, setProvEmail] = useState("");
  const [provOwnerName, setProvOwnerName] = useState("");
  const [provisioning, setProvisioning] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!canIssue) return;
    setLoading(true);
    setError(null);
    try {
      const data = await partnerLicenseService.getOverview();
      setPartnerLicense(data.partnerLicense);
      setKeys(data.keys);
      setSubTenants(data.subTenants);
    } catch (err: any) {
      setError(err?.message || (isId ? "Gagal memuat data lisensi." : "Failed to load licenses."));
    } finally {
      setLoading(false);
    }
  }, [canIssue, isId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const isMasterOwner = isPlatformOwner && genTargetType === "PLATFORM_OWNER";
      const isReseller = isPlatformOwner && genTargetType === "PARTNER";
      const parsedDuration = parseInt(genDuration, 10);
      const res = await partnerLicenseService.generateKey({
        label: genLabel.trim() || undefined,
        targetTenantType: isMasterOwner ? "PLATFORM_OWNER" : isReseller ? "PARTNER" : "STANDARD",
        planCode: isMasterOwner ? "ENTERPRISE" : genPlan,
        maxEmployees: isMasterOwner ? 0 : Math.max(1, parseInt(genSeats, 10) || 25),
        partnerMaxSubTenants: isReseller ? Math.max(1, parseInt(genPartnerMaxTenants, 10) || 10) : undefined,
        partnerMaxSeatPool: isReseller ? Math.max(1, parseInt(genPartnerMaxSeats, 10) || 250) : undefined,
        durationDays: isMasterOwner ? 0 : Number.isNaN(parsedDuration) ? 365 : Math.max(0, parsedDuration),
        keyExpiresInDays: Math.max(1, parseInt(genExpiry, 10) || 90),
      });
      setNewlyCreatedKey(res.plaintextKey);
      setCopiedKey(false);
      setGenLabel("");
      await loadOverview();
      showToast(isId ? "License key dibuat" : "License key generated", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to generate key", "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyPlaintext = async () => {
    if (!newlyCreatedKey) return;
    await navigator.clipboard.writeText(newlyCreatedKey);
    setCopiedKey(true);
    showToast(isId ? "Key disalin" : "Key copied", "success");
  };

  const handleRevokeKey = async (id: string) => {
    try {
      await partnerLicenseService.revokeKey(id);
      showToast(isId ? "Key dicabut" : "Key revoked", "info");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.message || "Failed to revoke key", "error");
    }
  };

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setProvisioning(true);
    try {
      await partnerLicenseService.provisionSubTenant({
        licenseKey: provKey.trim().toUpperCase(),
        businessName: provBusiness.trim(),
        ownerEmail: provEmail.trim().toLowerCase(),
        ownerName: provOwnerName.trim() || undefined,
      });
      setProvOpen(false);
      setProvKey("");
      setProvBusiness("");
      setProvEmail("");
      setProvOwnerName("");
      showToast(isId ? "Client berhasil dibuat" : "Client workspace created", "success");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.message || "Failed to provision client", "error");
    } finally {
      setProvisioning(false);
    }
  };

  const handleSubTenantAction = async (
    id: string,
    payload: { licenseStatus?: "ACTIVE" | "SUSPENDED"; extendDays?: number }
  ) => {
    try {
      await partnerLicenseService.updateSubTenant(id, payload);
      showToast(isId ? "Lisensi client diperbarui" : "Client license updated", "success");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.message || "Update failed", "error");
    }
  };

  const [upgradeKey, setUpgradeKey] = useState("");
  const [upgradingKey, setUpgradingKey] = useState(false);

  const handleActivateUpgradeKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upgradeKey.trim()) return;
    setUpgradingKey(true);
    try {
      await partnerLicenseService.activate(upgradeKey.trim().toUpperCase());
      setUpgradeKey("");
      showToast(
        isId ? "Lisensi workspace berhasil ditingkatkan!" : "Workspace license upgraded!",
        "success"
      );
      onAccessChanged?.();
    } catch (err: any) {
      showToast(err?.message || (isId ? "Gagal mengaktifkan key." : "Activation failed."), "error");
    } finally {
      setUpgradingKey(false);
    }
  };

  if (!canIssue) {
    return (
      <Card className="max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-accent-tint text-accent flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">
                {isId ? "Status Lisensi Workspace" : "Workspace License"}
              </h2>
              <p className="text-[12.5px] text-muted">
                {access?.planCode ?? "STANDARD"} ·{" "}
                {access?.maxEmployees === 0
                  ? "Unlimited"
                  : `${access?.maxEmployees ?? 50} ${isId ? "karyawan" : "seats"}`}
              </p>
            </div>
          </div>
          <Badge tone={statusTone(access?.licenseStatus ?? "ACTIVE")}>
            {access?.licenseStatus ?? "ACTIVE"}
          </Badge>
        </div>

        {access?.isOwner && (
          <form onSubmit={handleActivateUpgradeKey} className="pt-3 border-t border-separator space-y-2.5">
            <label className="block text-[12px] font-medium text-muted">
              {isId
                ? "Aktifkan Key Master Owner (Handover) atau Reseller"
                : "Activate Master Owner (Handover) or Reseller Key"}
            </label>
            <div className="flex items-center gap-2">
              <Input
                value={upgradeKey}
                onChange={(e) => setUpgradeKey(e.target.value.toUpperCase())}
                placeholder="AIRA-XXXX-XXXX-XXXX"
                className="font-mono uppercase"
                required
              />
              <Button type="submit" variant="primary" loading={upgradingKey} disabled={!upgradeKey.trim()}>
                {isId ? "Aktifkan" : "Activate"}
              </Button>
            </div>
          </form>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={loadOverview} />}

      {/* Quota Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card padding="sm" className="space-y-1">
          <p className="text-[11.5px] font-medium text-muted uppercase tracking-wide">
            {isId ? "Hak Lisensi" : "License Authority"}
          </p>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-semibold truncate">
              {isPlatformOwner
                ? isId
                  ? "Pemegang Sistem Penuh"
                  : "Full System Owner"
                : partnerLicense?.codePrefix ?? "PARTNER"}
            </span>
            <Badge tone="green">
              {isPlatformOwner ? "UNLIMITED" : partnerLicense?.status ?? "ACTIVE"}
            </Badge>
          </div>
        </Card>
        <Card padding="sm" className="space-y-1">
          <p className="text-[11.5px] font-medium text-muted uppercase tracking-wide">
            {isId ? "Client & Reseller Aktif" : "Active Workspaces"}
          </p>
          <p className="text-[20px] font-semibold tabular-nums">
            {partnerLicense?.usedSubTenants ?? 0}
            {!isPlatformOwner && partnerLicense?.maxSubTenants !== null && (
              <span className="text-[13px] text-muted font-normal">
                {" "}/ {partnerLicense?.maxSubTenants ?? 0}
              </span>
            )}
          </p>
        </Card>
        <Card padding="sm" className="space-y-1">
          <p className="text-[11.5px] font-medium text-muted uppercase tracking-wide">
            {isId ? "Total Kuota Karyawan Teralokasi" : "Allocated Seats"}
          </p>
          <p className="text-[20px] font-semibold tabular-nums">
            {partnerLicense?.allocatedSeats ?? 0}
            {!isPlatformOwner && partnerLicense?.maxSeatPool !== null && (
              <span className="text-[13px] text-muted font-normal">
                {" "}/ {partnerLicense?.maxSeatPool ?? 0}
              </span>
            )}
          </p>
        </Card>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            {
              value: "keys",
              label: isId ? "License Key" : "License Keys",
              count: keys.filter((k) => k.status === "AVAILABLE").length,
            },
            {
              value: "tenants",
              label: isId ? "Client & Reseller" : "Workspaces",
              count: subTenants.length,
            },
          ]}
        />
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={loadOverview} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {isId ? "Muat Ulang" : "Refresh"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setProvOpen(true)}>
            <Building2 className="w-3.5 h-3.5" />
            {isId ? "Buat Akun Client" : "Provision Client"}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setNewlyCreatedKey(null);
              setGenTargetType("STANDARD");
              setGenOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            {isId ? "Buat Key" : "Generate Key"}
          </Button>
        </div>
      </div>

      {tab === "keys" ? (
        <Card padding="none" className="overflow-hidden">
          {keys.length === 0 ? (
            <EmptyState
              icon={<KeyRound className="w-5 h-5" />}
              title={isId ? "Belum ada license key" : "No license keys yet"}
              action={
                <Button size="sm" variant="primary" onClick={() => setGenOpen(true)}>
                  <Plus className="w-3.5 h-3.5" />
                  {isId ? "Buat Key Pertama" : "Generate First Key"}
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-surface-alt border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <tr>
                    <th className="text-left px-4 py-2.5">Key</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Tipe" : "Tier"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Label / Email" : "Label / Email"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Paket" : "Plan"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Kursi" : "Seats"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Durasi" : "Duration"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Status" : "Status"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Aksi" : "Action"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {keys.map((k) => (
                    <tr key={k.id} className="hover:bg-surface-alt/50">
                      <td className="px-4 py-3 font-mono text-[12px] font-medium">{k.keyPrefix}</td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            k.targetTenantType === "PLATFORM_OWNER"
                              ? "blue"
                              : k.targetTenantType === "PARTNER"
                                ? "purple"
                                : "neutral"
                          }
                        >
                          {k.targetTenantType === "PLATFORM_OWNER"
                            ? "MASTER OWNER"
                            : k.targetTenantType === "PARTNER"
                              ? "RESELLER"
                              : "CLIENT"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted">{k.label || k.redeemedByEmail || "-"}</td>
                      <td className="px-4 py-3">{k.planCode}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {k.maxEmployees === 0 ? "Unlimited" : k.maxEmployees}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {k.durationDays === 0
                          ? "Lifetime"
                          : `${k.durationDays} ${isId ? "hari" : "d"}`}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={statusTone(k.status)}>{k.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {k.status === "AVAILABLE" ? (
                          <Button size="sm" variant="ghost" onClick={() => handleRevokeKey(k.id)}>
                            <Ban className="w-3.5 h-3.5 text-danger" />
                            {isId ? "Cabut" : "Revoke"}
                          </Button>
                        ) : (
                          <span className="text-[11px] text-subtle">
                            {k.redeemedAt
                              ? new Date(k.redeemedAt).toLocaleDateString(isId ? "id-ID" : "en-US")
                              : "-"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          {subTenants.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-5 h-5" />}
              title={isId ? "Belum ada client aktif" : "No clients yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-surface-alt border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <tr>
                    <th className="text-left px-4 py-2.5">Workspace</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Tipe" : "Tier"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Paket" : "Plan"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Kursi" : "Seats"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Berakhir" : "Expires"}</th>
                    <th className="text-left px-4 py-2.5">{isId ? "Status" : "Status"}</th>
                    <th className="text-right px-4 py-2.5">{isId ? "Aksi" : "Action"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {subTenants.map((st) => (
                    <tr key={st.id} className="hover:bg-surface-alt/50">
                      <td className="px-4 py-3 font-medium">{st.name}</td>
                      <td className="px-4 py-3">
                        <Badge tone={st.tenantType === "PARTNER" ? "purple" : "neutral"}>
                          {st.tenantType === "PARTNER" ? "RESELLER" : "CLIENT"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">{st.planCode}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {st.maxEmployees <= 0
                          ? isId
                            ? "Tak Terbatas"
                            : "Unlimited"
                          : st.maxEmployees}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {st.licenseExpiresAt
                          ? new Date(st.licenseExpiresAt).toLocaleDateString(isId ? "id-ID" : "en-US")
                          : "Lifetime"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={statusTone(st.licenseStatus)}>{st.licenseStatus}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleSubTenantAction(st.id, { extendDays: 30 })}
                        >
                          +30d
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleSubTenantAction(st.id, { extendDays: 365 })}
                        >
                          +1y
                        </Button>
                        {st.licenseStatus === "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              handleSubTenantAction(st.id, { licenseStatus: "SUSPENDED" })
                            }
                          >
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              handleSubTenantAction(st.id, { licenseStatus: "ACTIVE" })
                            }
                          >
                            {isId ? "Aktifkan" : "Reactivate"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Generate Key Sheet */}
      <Sheet
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title={isId ? "Buat License Key Baru" : "Generate License Key"}
      >
        {newlyCreatedKey ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-success-tint border border-[var(--hig-green)]/25 p-4 space-y-2.5">
              <p className="text-[12px] font-medium text-success">
                {isId
                  ? "Simpan key sekarang (tampil sekali). Client cukup login Google di Zulkan Desktop lalu tempel key ini."
                  : "Copy now (shown once). Clients sign in with Google in Zulkan Desktop and paste this key."}
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-surface border border-line rounded-lg px-3 py-2 font-mono text-[14px] font-semibold">
                  {newlyCreatedKey}
                </code>
                <Button size="sm" variant="primary" onClick={handleCopyPlaintext}>
                  {copiedKey ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copiedKey ? (isId ? "Tersalin" : "Copied") : isId ? "Salin" : "Copy"}
                </Button>
              </div>
            </div>
            <Button variant="secondary" className="w-full" onClick={() => setGenOpen(false)}>
              {isId ? "Selesai" : "Done"}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleGenerate} className="space-y-4">
            {isPlatformOwner && (
              <SegmentedControl
                value={genTargetType}
                onChange={setGenTargetType}
                options={[
                  { value: "STANDARD", label: isId ? "Client" : "Client" },
                  { value: "PARTNER", label: isId ? "Reseller" : "Reseller" },
                  { value: "PLATFORM_OWNER", label: "Master Owner" },
                ]}
              />
            )}
            <Field label={isId ? "Label (opsional)" : "Label (optional)"}>
              <Input
                value={genLabel}
                onChange={(e) => setGenLabel(e.target.value)}
                placeholder={
                  genTargetType === "PLATFORM_OWNER"
                    ? isId
                      ? "Handover Buyer Utama"
                      : "Buyer Handover"
                    : genTargetType === "PARTNER"
                      ? "Reseller Jakarta"
                      : "Kopi Senja Kemang"
                }
              />
            </Field>
            {genTargetType === "PLATFORM_OWNER" ? (
              <div className="space-y-3">
                <div className="rounded-xl bg-accent-tint/60 border border-accent/20 px-3.5 py-2.5 text-[12px] text-ink">
                  {isId
                    ? "Hak Penuh (Handover): Unlimited Client, Unlimited Karyawan, Lifetime, akses penuh Key License."
                    : "Full Handover Rights: Unlimited Clients, Unlimited Seats, Lifetime, full Key License access."}
                </div>
                <Field label={isId ? "Batas Klaim Key (hari)" : "Claim Expiry (days)"}>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={genExpiry}
                    onChange={(e) => setGenExpiry(e.target.value)}
                    required
                  />
                </Field>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={isId ? "Paket" : "Plan"}>
                    <Select
                      value={genPlan}
                      onChange={(e) =>
                        setGenPlan(e.target.value as "STARTER" | "STANDARD" | "PRO" | "ENTERPRISE")
                      }
                    >
                      <option value="STARTER">STARTER</option>
                      <option value="STANDARD">STANDARD</option>
                      <option value="PRO">PRO</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </Select>
                  </Field>
                  <Field label={isId ? "Kuota Karyawan" : "Max Seats"}>
                    <Input
                      type="number"
                      min={1}
                      max={10000}
                      value={genSeats}
                      onChange={(e) => setGenSeats(e.target.value)}
                      required
                    />
                  </Field>
                </div>
                {isPlatformOwner && genTargetType === "PARTNER" && (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={isId ? "Kuota Client Reseller" : "Reseller Sub-Tenants"}>
                      <Input
                        type="number"
                        min={1}
                        max={10000}
                        value={genPartnerMaxTenants}
                        onChange={(e) => setGenPartnerMaxTenants(e.target.value)}
                        required
                      />
                    </Field>
                    <Field label={isId ? "Pool Kursi Reseller" : "Reseller Seat Pool"}>
                      <Input
                        type="number"
                        min={1}
                        max={500000}
                        value={genPartnerMaxSeats}
                        onChange={(e) => setGenPartnerMaxSeats(e.target.value)}
                        required
                      />
                    </Field>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Field label={isId ? "Durasi (hari, 0 = Lifetime)" : "Duration (days, 0 = Lifetime)"}>
                    <Input
                      type="number"
                      min={0}
                      max={3650}
                      value={genDuration}
                      onChange={(e) => setGenDuration(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label={isId ? "Batas Klaim Key (hari)" : "Claim Expiry (days)"}>
                    <Input
                      type="number"
                      min={1}
                      max={365}
                      value={genExpiry}
                      onChange={(e) => setGenExpiry(e.target.value)}
                      required
                    />
                  </Field>
                </div>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setGenOpen(false)}>
                {isId ? "Batal" : "Cancel"}
              </Button>
              <Button type="submit" variant="primary" loading={generating}>
                {isId ? "Buat Key" : "Generate"}
              </Button>
            </div>
          </form>
        )}
      </Sheet>

      {/* Provision Sub-Tenant Sheet */}
      <Sheet
        open={provOpen}
        onClose={() => setProvOpen(false)}
        title={isId ? "Buat Workspace Client Langsung" : "Provision Client Workspace"}
      >
        <form onSubmit={handleProvision} className="space-y-4">
          <Field label="License Key">
            <Input
              value={provKey}
              onChange={(e) => setProvKey(e.target.value.toUpperCase())}
              placeholder="AIRA-XXXX-XXXX-XXXX"
              className="font-mono uppercase"
              required
            />
          </Field>
          <Field label={isId ? "Nama Usaha" : "Business Name"}>
            <Input
              value={provBusiness}
              onChange={(e) => setProvBusiness(e.target.value)}
              placeholder="Toko Maju Jaya"
              required
            />
          </Field>
          <Field label={isId ? "Email Owner Client" : "Client Owner Email"}>
            <Input
              type="email"
              value={provEmail}
              onChange={(e) => setProvEmail(e.target.value)}
              placeholder="owner@client.com"
              required
            />
          </Field>
          <Field label={isId ? "Nama Owner (opsional)" : "Owner Name (optional)"}>
            <Input
              value={provOwnerName}
              onChange={(e) => setProvOwnerName(e.target.value)}
              placeholder="Andi Wijaya"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setProvOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" loading={provisioning}>
              {isId ? "Buat Workspace" : "Create Workspace"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
