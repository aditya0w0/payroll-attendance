import { useCallback, useEffect, useState } from "react";
import { Building2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Card } from "@/components/hig/Card";
import { Button } from "@/components/hig/Button";
import { Badge } from "@/components/hig/Badge";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { Field, Input } from "@/components/hig/Field";
import { Sheet } from "@/components/hig/Sheet";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { branchService } from "@/services";
import type { BranchItem } from "@/domain/models";

export function BranchesView({ refreshSignal }: { refreshSignal: number }) {
  const { locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await branchService.list();
      setBranches(list);
    } catch (err: any) {
      setError(err?.message || (isId ? "Gagal memuat cabang." : "Failed to load branches."));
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
      await branchService.create({
        name: name.trim(),
        code: code.trim().toUpperCase() || undefined,
        address: address.trim() || null,
      });
      setOpen(false);
      setName("");
      setCode("");
      setAddress("");
      showToast(isId ? "Cabang ditambahkan" : "Branch added", "success");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Failed to add branch", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (branch: BranchItem) => {
    try {
      await branchService.remove(branch.id);
      showToast(isId ? "Cabang dihapus" : "Branch deleted", "info");
      await load();
    } catch (err: any) {
      showToast(err?.message || "Cannot delete branch", "error");
    }
  };

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-muted">
          {branches.length} {isId ? "cabang terdaftar" : "branches"}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {isId ? "Muat Ulang" : "Refresh"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            {isId ? "Tambah Cabang" : "Add Branch"}
          </Button>
        </div>
      </div>

      {branches.length === 0 && !loading ? (
        <Card>
          <EmptyState
            icon={<Building2 className="w-5 h-5" />}
            title={isId ? "Belum ada cabang" : "No branches yet"}
            action={
              <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                {isId ? "Tambah Cabang" : "Add Branch"}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {branches.map((b) => (
            <Card key={b.id} padding="sm" className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-semibold truncate">{b.name}</h3>
                    {b.isDefault && <Badge tone="blue">{isId ? "Utama" : "HQ"}</Badge>}
                  </div>
                  <p className="font-mono text-[11.5px] text-muted mt-0.5">{b.code}</p>
                </div>
                <Badge tone={b.isActive ? "green" : "neutral"}>
                  {b.isActive ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Inactive")}
                </Badge>
              </div>
              {b.address && <p className="text-[12px] text-muted truncate">{b.address}</p>}
              <div className="flex items-center justify-between pt-2 border-t border-separator text-[12px] text-muted">
                <span>
                  {b._count?.employees ?? 0} {isId ? "karyawan" : "staff"} ·{" "}
                  {b._count?.adminScopes ?? 0} {isId ? "admin" : "admins"}
                </span>
                {!b.isDefault && (
                  <Button size="icon" variant="ghost" onClick={() => handleDelete(b)}>
                    <Trash2 className="w-3.5 h-3.5 text-danger" />
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={isId ? "Cabang Baru" : "New Branch"}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label={isId ? "Nama Cabang" : "Branch Name"}>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Cabang Sudirman"
              required
            />
          </Field>
          <Field label={isId ? "Kode (opsional)" : "Code (optional)"}>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="SDR-01"
              className="font-mono uppercase"
            />
          </Field>
          <Field label={isId ? "Alamat (opsional)" : "Address (optional)"}>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Jl. Sudirman No. 12"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {isId ? "Simpan" : "Save"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
