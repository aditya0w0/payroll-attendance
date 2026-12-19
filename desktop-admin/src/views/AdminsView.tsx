import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2, UserCog } from "lucide-react";
import { Card } from "@/components/hig/Card";
import { Button } from "@/components/hig/Button";
import { Badge } from "@/components/hig/Badge";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { Field, Input, Select } from "@/components/hig/Field";
import { Sheet } from "@/components/hig/Sheet";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { adminAccessService, branchService } from "@/services";
import type {
  AdminRole,
  AdminScopeType,
  BranchItem,
  DelegatedAdminItem,
  OwnerAccountItem,
} from "@/domain/models";

const ROLE_OPTIONS: Array<{ value: Exclude<AdminRole, "OWNER">; label: string }> = [
  { value: "ORG_MANAGER", label: "Organization Manager" },
  { value: "REGIONAL_MANAGER", label: "Regional / Area Manager" },
  { value: "BRANCH_MANAGER", label: "Branch Manager" },
  { value: "SUPERVISOR", label: "Supervisor" },
];

export function AdminsView({ refreshSignal }: { refreshSignal: number }) {
  const { locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [owners, setOwners] = useState<OwnerAccountItem[]>([]);
  const [admins, setAdmins] = useState<DelegatedAdminItem[]>([]);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Exclude<AdminRole, "OWNER">>("BRANCH_MANAGER");
  const [scopeType, setScopeType] = useState<AdminScopeType>("SINGLE_BRANCH");
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, branchList] = await Promise.all([
        adminAccessService.list(),
        branchService.list(),
      ]);
      setOwners(res.owners);
      setAdmins(res.admins);
      setBranches(branchList);
    } catch (err: any) {
      setError(err?.message || (isId ? "Akses ditolak atau gagal memuat." : "Failed to load admins."));
    } finally {
      setLoading(false);
    }
  }, [isId]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const toggleBranch = (id: string) => {
    if (scopeType === "SINGLE_BRANCH") {
      setSelectedBranches([id]);
      return;
    }
    setSelectedBranches((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminAccessService.create({
        email: email.trim().toLowerCase(),
        name: name.trim() || undefined,
        password: password || undefined,
        role,
        scopeType,
        branchIds: scopeType === "ORGANIZATION" ? [] : selectedBranches,
      });
      setOpen(false);
      setEmail("");
      setName("");
      setPassword("");
      setSelectedBranches([]);
      showToast(isId ? "Admin ditambahkan" : "Admin assigned", "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Failed to assign admin", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await adminAccessService.remove(id);
      showToast(isId ? "Akses admin dicabut" : "Admin access revoked", "info");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Failed to revoke access", "error");
    }
  };

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-muted">
          {owners.length} Owner · {admins.length} {isId ? "manager delegasi" : "delegated"}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {isId ? "Muat Ulang" : "Refresh"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            {isId ? "Tambah Manager" : "Assign Manager"}
          </Button>
        </div>
      </div>

      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-alt border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
              <tr>
                <th className="text-left px-4 py-2.5">{isId ? "Akun" : "Account"}</th>
                <th className="text-left px-4 py-2.5">{isId ? "Role" : "Role"}</th>
                <th className="text-left px-4 py-2.5">{isId ? "Cakupan" : "Scope"}</th>
                <th className="text-left px-4 py-2.5">{isId ? "Status" : "Status"}</th>
                <th className="text-right px-4 py-2.5">{isId ? "Aksi" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {owners.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium">{o.username}</div>
                    <div className="text-[11.5px] text-muted">{o.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone="blue">OWNER</Badge>
                  </td>
                  <td className="px-4 py-3 text-muted">{isId ? "Semua Cabang" : "Organization"}</td>
                  <td className="px-4 py-3">
                    <Badge tone="green">{o.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right text-[11px] text-subtle">Primary</td>
                </tr>
              ))}
              {admins.map((a) => (
                <tr key={a.id} className="hover:bg-surface-alt/50">
                  <td className="px-4 py-3">
                    <div className="font-medium">{a.username}</div>
                    <div className="text-[11.5px] text-muted">{a.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone="neutral">{a.role}</Badge>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {a.scopeType === "ORGANIZATION"
                      ? (isId ? "Semua Cabang" : "All Branches")
                      : a.branches.map((b) => b.name).join(", ") || "-"}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={a.status === "ACTIVE" ? "green" : "red"}>{a.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button size="icon" variant="ghost" onClick={() => handleRevoke(a.id)}>
                      <Trash2 className="w-3.5 h-3.5 text-danger" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {admins.length === 0 && (
          <div className="border-t border-separator">
            <EmptyState
              icon={<UserCog className="w-5 h-5" />}
              title={isId ? "Belum ada manager delegasi" : "No delegated managers"}
            />
          </div>
        )}
      </Card>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={isId ? "Tambah Manager Delegasi" : "Assign Manager"}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Email">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@bisnis.com"
              required
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={isId ? "Nama (opsional)" : "Name (optional)"}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Siti" />
            </Field>
            <Field label={isId ? "Password (opsional)" : "Password (optional)"}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 8 chars"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Role">
              <Select
                value={role}
                onChange={(e) => setRole(e.target.value as Exclude<AdminRole, "OWNER">)}
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={isId ? "Cakupan" : "Scope"}>
              <Select
                value={scopeType}
                onChange={(e) => {
                  setScopeType(e.target.value as AdminScopeType);
                  setSelectedBranches([]);
                }}
              >
                <option value="SINGLE_BRANCH">{isId ? "Satu Cabang" : "Single Branch"}</option>
                <option value="SELECTED_BRANCHES">{isId ? "Cabang Pilihan" : "Selected Branches"}</option>
                <option value="ORGANIZATION">{isId ? "Semua Cabang" : "Organization"}</option>
              </Select>
            </Field>
          </div>
          {scopeType !== "ORGANIZATION" && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-ink">
                {isId ? "Pilih Cabang" : "Select Branches"}
              </div>
              <div className="flex flex-wrap gap-2">
                {branches.map((b) => {
                  const selected = selectedBranches.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleBranch(b.id)}
                      className={`px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors ${
                        selected
                          ? "bg-accent-solid text-white border-transparent"
                          : "bg-surface border-control-line text-ink hover:bg-pill"
                      }`}
                    >
                      {b.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {isId ? "Simpan" : "Assign"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
