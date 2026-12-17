import { FormEvent, useEffect, useState } from "react";
import { api, apiFetchBlob, apiResponse, saveBlob } from "../lib/api";
import { createZipFromBlobs, uniqueZipNames } from "../lib/zip";
import { emitNotificationsChanged, notify } from "../lib/toast";
import type { Role, User } from "../types";
import ConfirmDialog from "../components/ConfirmDialog";
import StatusPill from "../components/StatusPill";
import { Spinner } from "../components/icons";
import { usePicPresence } from "../lib/presence";

type AdminUser = User & { is_active: number; created_at: string };
type EvidenceRow = {
  id: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number;
  created_at: string;
  finding_id: string;
  action_plan_id: string;
  finding_judul: string;
  nomor: string;
  uploaded_by_nama: string;
};

function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function AdminSettings({ user }: { user: User }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [toggleTarget, setToggleTarget] = useState<AdminUser | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [resetLink, setResetLink] = useState<{ nama: string; url: string; expiresAt: string } | null>(null);
  const [resetBusyId, setResetBusyId] = useState<string | null>(null);
  const [resetCopied, setResetCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [nama, setNama] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("PIC");
  const [departemen, setDepartemen] = useState("");
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNama, setEditNama] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState<Role>("PIC");
  const [editDepartemen, setEditDepartemen] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [evidence, setEvidence] = useState<EvidenceRow[]>([]);
  const [evidenceTotals, setEvidenceTotals] = useState<{ count: number; bytes: number }>({ count: 0, bytes: 0 });
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProgress, setBackupProgress] = useState<string | null>(null);
  const [odStatus, setOdStatus] = useState<{
    connected: boolean; account_name: string | null; last_error: string | null;
    folder: string; redirect_uri: string; expires_at: string | null;
  } | null>(null);
  const [odBusy, setOdBusy] = useState(false);
  const { onlineById, loaded: presenceLoaded } = usePicPresence();
  const [deleteTarget, setDeleteTarget] = useState<EvidenceRow | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllText, setDeleteAllText] = useState("");
  const [deleteAllBusy, setDeleteAllBusy] = useState(false);
  const [unassignedCount, setUnassignedCount] = useState<number | null>(null);
  const [assignPicId, setAssignPicId] = useState("");
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignConfirmOpen, setAssignConfirmOpen] = useState(false);

  const eligibleIds = evidence.filter((row) => downloadedIds.has(row.id)).map((row) => row.id);
  const allEligibleSelected = eligibleIds.length > 0 && eligibleIds.every((id) => selectedIds.has(id));
  const someEligibleSelected = eligibleIds.some((id) => selectedIds.has(id));

  async function loadEvidence() {
    setEvidenceLoading(true);
    try {
      const res = await api<{ data: EvidenceRow[]; total_count: number; total_bytes: number }>("/api/admin/evidence");
      const rows = res.data || [];
      setEvidence(rows);
      setEvidenceTotals({ count: res.total_count || 0, bytes: res.total_bytes || 0 });
      const present = new Set(rows.map((row) => row.id));
      setSelectedIds((prev) => new Set([...prev].filter((id) => present.has(id) && downloadedIds.has(id))));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memuat daftar bukti");
    } finally {
      setEvidenceLoading(false);
    }
  }

  function safeZipName(name: string) {
    return name.replace(/[\\/:*?"<>|\r\n]/g, "_").trim() || "evidence";
  }

  async function submitDeleteAll(e: FormEvent) {
    e.preventDefault();
    if (deleteAllBusy || deleteAllText.trim() !== "HAPUS SEMUA") return;
    setDeleteAllBusy(true);
    try {
      const res = await api<{ message: string; archived: number }>("/api/admin/findings/archive-all", {
        method: "POST",
        body: JSON.stringify({ confirm: "HAPUS SEMUA" }),
      });
      notify.success(res.message);
      setShowDeleteAll(false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal mengarsipkan temuan");
    } finally {
      setDeleteAllBusy(false);
    }
  }

  async function loadUnassignedCount() {
    try {
      const res = await api<{ count: number }>("/api/admin/action-plans/unassigned");
      setUnassignedCount(res.count);
    } catch {
      setUnassignedCount(null);
    }
  }
  useEffect(() => { void loadUnassignedCount(); }, []);

  async function confirmReassign() {
    if (assignBusy || !assignPicId) return;
    setAssignBusy(true);
    try {
      const res = await api<{ message: string; reassigned: number }>("/api/admin/action-plans/reassign-unassigned", {
        method: "POST",
        body: JSON.stringify({ to_pic_id: assignPicId }),
      });
      notify.success(res.message);
      setAssignConfirmOpen(false);
      setAssignPicId("");
      await loadUnassignedCount();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menetapkan PIC");
    } finally {
      setAssignBusy(false);
    }
  }

  async function connectOneDrive() {
    if (odBusy) return;
    setOdBusy(true);
    try {
      const res = await api<{ url: string }>("/api/onedrive/connect");
      window.location.href = res.url;
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memulai koneksi OneDrive");
      setOdBusy(false);
    }
  }
  async function disconnectOneDrive() {
    if (odBusy) return;
    setOdBusy(true);
    try {
      await api("/api/onedrive/disconnect", { method: "POST" });
      notify.success("Koneksi OneDrive diputuskan");
      const fresh = await api<typeof odStatus>("/api/onedrive/status");
      setOdStatus(fresh);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memutuskan OneDrive");
    } finally {
      setOdBusy(false);
    }
  }

  async function downloadBackup() {
    setBackupBusy(true);
    try {
      const now = new Date();
      const stamp = now.toISOString().slice(0, 10);
      const jsonBlob = await apiFetchBlob("/api/admin/backup");
      const jsonText = await jsonBlob.text();

      type EvidenceFileEntry = { id: string; file_name: string; download_url: string };
      const manifestRes = await apiResponse("/api/admin/evidence-files");
      const manifest = await manifestRes.json() as { data?: EvidenceFileEntry[] };
      const files = manifest.data || [];

      const entries: { name: string; blob: Blob; }[] = [];
      const succeeded: string[] = [];
      const failed: { id: string; file_name: string; reason: string }[] = [];
      // Unduh bukti paralel terbatas (4 bersamaan) agar backup berisi banyak
      // berkas besar tidak menunggu satu per satu; hasil tetap urut nama file.
      const CONCURRENCY = 4;
      if (files.length > 0) setBackupProgress(`Mengunduh bukti 0/${files.length}…`);
      for (let i = 0; i < files.length; i += CONCURRENCY) {
        const chunk = files.slice(i, i + CONCURRENCY);
        const results = await Promise.all(chunk.map(async (file) => {
          try {
            const blob = await apiFetchBlob(file.download_url);
            return { ok: true as const, file, blob };
          } catch (e) {
            return { ok: false as const, file, reason: e instanceof Error ? e.message : "Gagal diunduh" };
          }
        }));
        for (const r of results) {
          if (r.ok) {
            entries.push({ name: `evidence/${safeZipName(r.file.file_name)}`, blob: r.blob });
            succeeded.push(r.file.id);
          } else {
            failed.push({ id: r.file.id, file_name: r.file.file_name, reason: r.reason });
          }
        }
        setBackupProgress(`Mengunduh bukti ${Math.min(i + CONCURRENCY, files.length)}/${files.length}…`);
      }
      setBackupProgress(null);

      const uniqueEntries = uniqueZipNames(entries);
      const readme = [
        "Backup Internal Audit Downstream (IA-DS)",
        `Dibuat: ${now.toLocaleString("id-ID")}`,
        "",
        `backup-ia-ds-${stamp}.json — snapshot seluruh data inti (tanpa password_hash pengguna).`,
        `evidence/ — ${succeeded.length} file bukti asli hasil upload PIC dari penyimpanan OneDrive.`,
        failed.length ? `Gagal diunduh: ${failed.map((f) => `${f.file_name} (${f.reason})`).join("; ")}` : "Semua file bukti berhasil disertakan.",
        "",
        "Hanya bukti yang berhasil disertakan pada ZIP ini yang dapat dipilih untuk dihapus massal di panel Admin.",
      ].join("\n") + "\n";

      const zip = await createZipFromBlobs([
        ...uniqueEntries,
        { name: `backup-ia-ds-${stamp}.json`, blob: new Blob([jsonText], { type: "application/json" }), modified: now },
        { name: "README.txt", blob: new Blob([readme], { type: "text/plain" }), modified: now },
      ]);
      saveBlob(zip, `backup-ia-ds-${stamp}.zip`);
      setDownloadedIds(new Set(succeeded));
      setSelectedIds(new Set());
      if (failed.length) {
        notify.error(`Backup ZIP terunduh dengan ${failed.length} bukti gagal disertakan. Lihat README.txt untuk detailnya.`);
      } else {
        notify.success(`Backup ZIP berhasil diunduh (${succeeded.length} file bukti disertakan)`);
      }
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal mengunduh backup");
    } finally {
      setBackupBusy(false);
      setBackupProgress(null);
    }
  }

  function toggleSelectAllDownloaded() {
    setSelectedIds(() => (allEligibleSelected ? new Set<string>() : new Set(eligibleIds)));
  }

  function toggleSelect(id: string) {
    if (!downloadedIds.has(id)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function confirmBulkDelete() {
    const targets = evidence.filter((row) => selectedIds.has(row.id) && downloadedIds.has(row.id));
    if (!targets.length) return;
    setBulkBusy(true);
    let ok = 0;
    const failedNames: string[] = [];
    try {
      for (const row of targets) {
        try {
          await api(`/api/evidence/${row.id}`, { method: "DELETE" });
          ok += 1;
        } catch {
          failedNames.push(row.file_name);
        }
      }
      if (ok) notify.success(`${ok} bukti yang sudah diunduh berhasil dihapus`);
      if (failedNames.length) notify.error(`${failedNames.length} bukti gagal dihapus: ${failedNames.join(", ")}`);
      setBulkDeleteOpen(false);
      setSelectedIds(new Set());
      await loadEvidence();
    } finally {
      setBulkBusy(false);
    }
  }

  async function confirmDeleteEvidence() {
    if (!deleteTarget) return;
    setEvidenceBusy(deleteTarget.id);
    try {
      await api(`/api/evidence/${deleteTarget.id}`, { method: "DELETE" });
      notify.success("Bukti dihapus dan penyimpanan OneDrive dibebaskan");
      setDeleteTarget(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deleteTarget.id);
        return next;
      });
      await loadEvidence();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal menghapus bukti");
    } finally {
      setEvidenceBusy(null);
    }
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data: AdminUser[] }>("/api/admin/users");
      setUsers(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    loadEvidence();
    api<typeof odStatus>("/api/onedrive/status").then(setOdStatus).catch(() => setOdStatus(null));
    // Hasil callback OAuth Microsoft (?onedrive=connected|error) ditampilkan sekali.
    const params = new URLSearchParams(window.location.search);
    const result = params.get("onedrive");
    if (result) {
      if (result === "connected") {
        const acc = params.get("account");
        notify.success(`OneDrive terhubung${acc ? `: ${acc}` : ""}`);
      } else {
        notify.error(`Gagal menghubungkan OneDrive: ${params.get("reason") || "tidak diketahui"}`);
      }
      params.delete("onedrive"); params.delete("reason"); params.delete("account");
      window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
      api<typeof odStatus>("/api/onedrive/status").then(setOdStatus).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createUser(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ nama, email, password, role, departemen }),
      });
      setNama("");
      setEmail("");
      setPassword("");
      setDepartemen("");
      setRole("PIC");
      notify.success("Pengguna baru ditambahkan");
      load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Gagal menambah user";
      notify.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(u: AdminUser) {
    try {
      await api(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: u.is_active === 1 ? false : true }),
      });
      emitNotificationsChanged();
      load();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal mengubah status");
    }
  }

  // Konfirmasi dulu sebelum mengubah status akun (NN/g #5 Error Prevention) — cegah salah klik.
  async function confirmToggle() {
    if (!toggleTarget || toggleBusy) return;
    setToggleBusy(true);
    try {
      await toggleActive(toggleTarget);
    } finally {
      setToggleBusy(false);
      setToggleTarget(null);
    }
  }

  async function makeResetLink(u: AdminUser) {
    if (resetBusyId) return;
    setResetBusyId(u.id);
    setResetCopied(false);
    try {
      const res = await api<{ reset_url: string; expires_at: string }>(`/api/admin/users/${u.id}/reset-link`, { method: "POST" });
      setResetLink({ nama: u.nama, url: res.reset_url, expiresAt: res.expires_at });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal membuat tautan reset password");
    } finally {
      setResetBusyId(null);
    }
  }

  function startEdit(u: AdminUser) {
    setEditingId(u.id);
    setEditNama(u.nama || "");
    setEditEmail(u.email || "");
    setEditRole((u.role as Role) || "PIC");
    setEditDepartemen(u.departemen || "");
    setEditPassword("");
  }

  function cancelEdit() {
    setEditingId(null);
  }

  async function saveEdit(u: AdminUser) {
    if (editPassword.length > 0 && editPassword.length < 10) {
      const msg = "Password baru minimal 10 karakter";
      notify.error(msg);
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        nama: editNama,
        email: editEmail,
        role: editRole,
        departemen: editDepartemen,
      };
      if (editPassword.length >= 10) body.password = editPassword;
      await api(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setEditingId(null);
      notify.success("Data pengguna diperbarui");
      load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Gagal memperbarui user";
      notify.error(msg);
    } finally {
      setSavingEdit(false);
    }
  }

  const inputClass = "field";

  const filteredUsers = users.filter((u) => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return true;
    return [u.nama, u.email, u.role, u.departemen || ""].join(" ").toLowerCase().includes(q);
  });

  return (
    <div className="space-y-5 animate-fadeIn">
      <h2 className="sr-only">Manajemen Pengguna</h2>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-xl">
          {error}
        </div>
      )}

      {/* Form Tambah User (Kaca) */}
      <form onSubmit={createUser} className="glass-panel p-5 rounded-xl grid md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <h3 className="text-slate-900 font-bold mb-4">Tambah Pengguna Baru</h3>
        </div>
        
        <div>
          <label htmlFor="a-nama" className="field-label">Nama Lengkap</label>
          <input id="a-nama" required placeholder="Nama" value={nama} onChange={(e) => setNama(e.target.value)} className={inputClass} autoComplete="name" />
        </div>
        <div>
          <label htmlFor="a-email" className="field-label">Email</label>
          <input id="a-email" required type="email" placeholder="email@perusahaan.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} autoComplete="email" />
        </div>
        <div>
          <label htmlFor="a-password" className="field-label">Password Sementara</label>
          <input id="a-password" required type="password" minLength={10} placeholder="Minimal 10 karakter" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} autoComplete="new-password" />
        </div>
        <div>
          <label htmlFor="a-role" className="field-label">Role / Hak Akses</label>
          <select id="a-role" value={role} onChange={(e) => setRole(e.target.value as Role)} className={`${inputClass} select-chevron`}>
            <option value="PIC">PIC</option>
            <option value="Auditor">Internal Auditor</option>
            <option value="Admin">Administrator</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label htmlFor="a-departemen" className="field-label">Departemen (Opsional)</label>
          <input id="a-departemen" placeholder="Contoh: Produksi, Keuangan" value={departemen} onChange={(e) => setDepartemen(e.target.value)} className={inputClass} />
        </div>
        <button
          disabled={saving}
          type="submit"
          className="btn-primary md:col-span-2"
        >
          {saving ? "Menyimpan…" : "Tambahkan Pengguna"}
        </button>
      </form>

      {/* Tabel User (Kaca) */}
      <div className="glass-panel rounded-xl overflow-hidden mt-5">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-900/[0.08] bg-slate-900/[0.03] px-4 py-3">
          <div>
            <h3 className="text-slate-900 font-bold">Daftar Pengguna</h3>
            <p className="mt-0.5 text-xs text-slate-500">{filteredUsers.length} dari {users.length} pengguna</p>
          </div>
          <div>
            <label htmlFor="user-search" className="sr-only">Cari pengguna</label>
            <input id="user-search" type="search" value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Cari nama, email, role, departemen…" className="field w-64 max-w-[72vw]" />
          </div>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-10 font-medium text-slate-600"><Spinner className="h-5 w-5 text-teal-700" />Memuat data user…</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-900/[0.04] border-b border-slate-900/10">
                <tr>
                  <th scope="col" className="th">Nama</th>
                  <th scope="col" className="th">Email</th>
                  <th scope="col" className="th">Role</th>
                  <th scope="col" className="th">Status</th>
                  <th scope="col" className="th text-right">Aksi</th>
                </tr>
              </thead>
                            <tbody className="divide-y divide-slate-900/10">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-900/5 transition-colors">
                    {editingId === u.id ? (
                      <td colSpan={5} className="p-4">
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                          <div>
                            <label htmlFor={`edit-nama-${u.id}`} className="field-label">Nama Lengkap</label>
                            <input id={`edit-nama-${u.id}`} className={inputClass} value={editNama} onChange={(e) => setEditNama(e.target.value)} />
                          </div>
                          <div>
                            <label htmlFor={`edit-email-${u.id}`} className="field-label">Email</label>
                            <input id={`edit-email-${u.id}`} className={inputClass} type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                          </div>
                          <div>
                            <label htmlFor={`edit-role-${u.id}`} className="field-label">Role</label>
                            <select id={`edit-role-${u.id}`} className={`${inputClass} select-chevron`} value={editRole} onChange={(e) => setEditRole(e.target.value as Role)}>
                              <option value="PIC">PIC</option>
                              <option value="Auditor">Auditor</option>
                              <option value="Admin">Admin</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-dept-${u.id}`} className="field-label">Departemen</label>
                            <input id={`edit-dept-${u.id}`} className={inputClass} placeholder="Departemen" value={editDepartemen} onChange={(e) => setEditDepartemen(e.target.value)} />
                          </div>
                          <div>
                            <label htmlFor={`edit-pw-${u.id}`} className="field-label">Password Baru (kosongkan bila tetap)</label>
                            <input id={`edit-pw-${u.id}`} className={inputClass} type="password" placeholder="Min. 10 karakter" value={editPassword} onChange={(e) => setEditPassword(e.target.value)} autoComplete="new-password" />
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <button onClick={() => saveEdit(u)} disabled={savingEdit} className="btn-success px-5">{savingEdit ? "Menyimpan…" : "Simpan Perubahan"}</button>
                          <button onClick={cancelEdit} className="btn-secondary px-5">Batal</button>
                        </div>
                      </td>
                    ) : (
                      <>
                        <td className="px-4 py-3 text-slate-700 font-medium">
                          <span className="flex items-center gap-1.5">
                            {u.nama}
                            {u.role === "PIC" && presenceLoaded && (
                              <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${onlineById[u.id] ? "bg-emerald-500" : "bg-slate-300"}`} title={onlineById[u.id] ? "Online" : "Offline"} aria-label={onlineById[u.id] ? "Online" : "Offline"} />
                            )}
                          </span>
                          {u.departemen ? <span className="block text-xs font-normal text-slate-500">{u.departemen}</span> : null}
                          {u.role === "PIC" && presenceLoaded && <span className="block text-xs font-normal text-slate-500">{onlineById[u.id] ? "Online" : "Offline"}</span>}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{u.email}</td>
                        <td className="px-4 py-3">
                          <StatusPill text={u.role} kind="role" />
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                            u.is_active === 1
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            {u.is_active === 1 ? "Aktif" : "Pending (Belum Disetujui)"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            <button onClick={() => startEdit(u)} className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900 lg:min-h-[32px]">Edit</button>
                            <button
                              onClick={() => void makeResetLink(u)}
                              disabled={resetBusyId !== null || u.is_active !== 1}
                              title={u.is_active === 1 ? "Buat tautan reset password untuk pengguna ini" : "Akun belum aktif"}
                              className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-teal-700 transition-colors hover:bg-teal-50 disabled:text-slate-500 lg:min-h-[32px]"
                            >
                              {resetBusyId === u.id ? "Membuat…" : "Tautan Reset"}
                            </button>
                            <button
                              onClick={() => setToggleTarget(u)}
                              disabled={u.id === user.id}
                              className={`inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold transition-colors disabled:text-slate-500 lg:min-h-[32px] ${
                                u.is_active === 1
                                  ? 'text-red-700 hover:bg-red-50 hover:text-red-700'
                                  : 'text-teal-700 hover:bg-teal-50 hover:text-teal-700'
                              }`}
                            >
                              {u.is_active === 1 ? "Nonaktifkan" : "Aktifkan Akun"}
                            </button>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr><td colSpan={5} className="p-8 text-center text-sm text-slate-500">Tidak ada pengguna yang cocok dengan pencarian.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Koneksi OneDrive (delegated) */}
      <section className="glass-panel rounded-2xl p-5" aria-label="Koneksi OneDrive">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900">Koneksi OneDrive</h3>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">
              Bukti disimpan ke OneDrive akun yang Anda hubungkan. Izin bersifat <em>delegated</em> (sebatas akun itu),
              dan token hanya disimpan di server — tidak pernah dikirim ke browser.
            </p>
          </div>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${odStatus?.connected ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
            <span className={`h-2 w-2 rounded-full ${odStatus?.connected ? "bg-emerald-500" : "bg-amber-400"}`} aria-hidden="true" />
            {odStatus === null ? "Memeriksa…" : odStatus.connected ? `Terhubung${odStatus.account_name ? ` · ${odStatus.account_name}` : ""}` : "Belum terhubung"}
          </span>
        </div>
        {odStatus?.last_error && (
          <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-800">
            <strong className="font-bold">Koneksi bermasalah:</strong> {odStatus.last_error}
            <div className="mt-1">Hubungkan ulang lewat tombol di bawah.</div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void connectOneDrive()} disabled={odBusy} className="btn-primary px-4">
            {odBusy ? "Memproses…" : odStatus?.connected ? "Hubungkan Ulang" : "Hubungkan OneDrive"}
          </button>
          {odStatus?.connected && (
            <button type="button" onClick={() => void disconnectOneDrive()} disabled={odBusy} className="btn-secondary px-4">
              Putuskan
            </button>
          )}
        </div>
        {odStatus && (
          <dl className="mt-4 grid gap-1.5 text-xs text-slate-500">
            <div className="flex flex-wrap gap-1"><dt className="font-bold text-slate-600">Folder tujuan:</dt><dd className="font-mono">{odStatus.folder}</dd></div>
            <div className="flex flex-wrap gap-1"><dt className="font-bold text-slate-600">Redirect URI (daftarkan di Azure Portal):</dt><dd className="break-all font-mono">{odStatus.redirect_uri}</dd></div>
          </dl>
        )}
      </section>

      {/* Backup & Penyimpanan Bukti */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-900/[0.08] bg-slate-900/[0.03] px-4 py-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h3 className="text-slate-900 font-bold">Backup & Penyimpanan Bukti</h3>
            <p className="mt-1 text-xs text-slate-600">Unduh seluruh data (tanpa password) beserta file bukti asli sebagai ZIP, lalu kelola file bukti di penyimpanan OneDrive.</p>
          </div>
          <button
            onClick={downloadBackup}
            disabled={backupBusy}
            className="btn-primary"
          >
            {backupBusy ? (backupProgress ?? "Menyiapkan backup…") : "Unduh Backup ZIP (termasuk bukti)"}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-slate-900/10 p-5 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3">
            <div className="text-2xs font-bold uppercase tracking-wider text-slate-500">Jumlah File Bukti</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{evidenceTotals.count}</div>
          </div>
          <div className="rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3">
            <div className="text-2xs font-bold uppercase tracking-wider text-slate-500">Total Ukuran Bukti</div>
            <div className="mt-1 text-xl font-bold text-teal-700">{formatBytes(evidenceTotals.bytes)}</div>
          </div>
          <div className="col-span-2 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3 sm:col-span-1">
            <div className="text-2xs font-bold uppercase tracking-wider text-slate-500">Aksi</div>
            <button onClick={loadEvidence} disabled={evidenceLoading} className="inline-flex min-h-[44px] items-center text-sm font-bold text-teal-700 hover:text-teal-800 disabled:opacity-50">
              {evidenceLoading ? "Memuat…" : "Muat ulang daftar"}
            </button>
          </div>
        </div>

        {evidenceLoading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-slate-600"><Spinner className="h-5 w-5 text-teal-700" />Memuat daftar bukti…</div>
        ) : evidence.length === 0 ? (
          <div className="p-10 text-center text-slate-600 italic">Belum ada file bukti yang tersimpan.</div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-900/10 bg-slate-900/[0.04] px-5 py-3 text-xs text-slate-600">
              <span>
                {downloadedIds.size === 0
                  ? "Belum ada bukti yang diunduh pada sesi ini. Unduh Backup ZIP terlebih dahulu agar file bukti asli masuk ke ZIP dan dapat dipilih untuk dihapus massal."
                  : `${downloadedIds.size} bukti berhasil masuk ZIP sesi ini • ${selectedIds.size} dipilih untuk dihapus`}
              </span>
              <button
                type="button"
                onClick={() => setBulkDeleteOpen(true)}
                disabled={bulkBusy || selectedIds.size === 0}
                className="btn-danger ml-auto px-4"
              >
                Hapus yang Dipilih ({selectedIds.size})
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-900/[0.04] border-b border-slate-900/10">
                  <tr>
                    <th scope="col" className="w-12 p-2">
                      <label className="flex min-h-[44px] cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-teal-700"
                          aria-label="Pilih semua bukti yang sudah diunduh"
                          checked={allEligibleSelected}
                          ref={(el) => { if (el) el.indeterminate = !allEligibleSelected && someEligibleSelected; }}
                          onChange={toggleSelectAllDownloaded}
                          disabled={eligibleIds.length === 0 || bulkBusy}
                          title={eligibleIds.length === 0 ? "Tidak ada bukti yang sudah diunduh pada sesi ini" : "Pilih semua bukti yang sudah masuk ZIP"}
                        />
                      </label>
                    </th>
                    <th scope="col" className="th">File</th>
                    <th scope="col" className="th">Temuan</th>
                    <th scope="col" className="th">Ukuran</th>
                    <th scope="col" className="th">Diunggah</th>
                    <th scope="col" className="th text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/10">
                  {evidence.map((row) => {
                    const downloaded = downloadedIds.has(row.id);
                    return (
                      <tr key={row.id} className="hover:bg-slate-900/5 transition-colors">
                        <td className="p-2">
                          <label className="flex min-h-[44px] cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-teal-700"
                              aria-label={`Pilih ${row.file_name} untuk dihapus`}
                              checked={selectedIds.has(row.id)}
                              onChange={() => toggleSelect(row.id)}
                              disabled={!downloaded || bulkBusy}
                              title={downloaded ? "Bukti sudah masuk ZIP sesi ini" : "Belum masuk ZIP sesi ini — unduh Backup ZIP dulu"}
                            />
                          </label>
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          <div className="max-w-[220px] truncate font-medium" title={row.file_name}>{row.file_name}</div>
                          <div className="text-xs text-slate-500">
                            {row.uploaded_by_nama}
                            {downloaded && <span className="ml-2 text-emerald-700">• sudah di ZIP</span>}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          <div className="font-mono text-xs text-teal-700">{row.nomor}</div>
                          <div className="max-w-[220px] truncate text-xs" title={row.finding_judul}>{row.finding_judul}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{formatBytes(row.size_bytes)}</td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap text-xs">
                          {new Date(row.created_at).toLocaleDateString("id-ID")}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => setDeleteTarget(row)}
                            disabled={evidenceBusy === row.id}
                            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-bold text-red-700 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                          >
                            {evidenceBusy === row.id ? "…" : "Hapus"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Penetapan PIC Massal */}
      <section className="glass-panel rounded-xl p-5" aria-label="Penetapan PIC massal">
        <h3 className="font-bold text-slate-900">Penetapan PIC Massal</h3>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">
          Action plan hasil import yang nama PIC-nya tidak cocok dengan pengguna aktif ditugaskan ke akun{" "}
          <strong className="text-slate-700">PIC Belum Ditentukan</strong>. Pilih PIC aktif untuk menetapkan semua
          action plan tersebut sekaligus — nama asli dari Excel tetap tersimpan pada temuannya.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="reassign-pic" className="field-label">Tugaskan ke PIC</label>
            <select id="reassign-pic" className="field select-chevron" value={assignPicId} onChange={(e) => setAssignPicId(e.target.value)}>
              <option value="">Pilih PIC aktif...</option>
              {users.filter((u) => u.role === "PIC" && u.is_active === 1).map((u) => (
                <option key={u.id} value={u.id}>{u.nama}{presenceLoaded ? (onlineById[u.id] ? " (Online)" : " (Offline)") : ""}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!assignPicId || !unassignedCount}
            onClick={() => setAssignConfirmOpen(true)}
            className="btn-primary px-4"
          >
            Tetapkan Massal…
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          {unassignedCount === null ? "Memuat jumlah action plan…" : `${unassignedCount} action plan menunggu penetapan PIC`}
        </p>
      </section>

      {/* Zona Berbahaya — hapus semua temuan (arsip massal) */}
      <section className="rounded-xl border border-red-200 bg-red-500/[0.04] p-5" aria-label="Zona berbahaya">
        <h3 className="font-bold text-red-700">Zona Berbahaya — Hapus Semua Temuan</h3>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
          Mengarsipkan <strong className="text-slate-900">seluruh temuan aktif beserta semua action plan-nya</strong> sekaligus.
          Temuan tidak terhapus permanen dan tetap dapat dipulihkan satu per satu oleh Admin dari Daftar Temuan (tampilan arsip).
          Bukti di penyimpanan tidak ikut terhapus. Unduh Backup ZIP terlebih dahulu sebelum melanjutkan.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={downloadBackup} disabled={backupBusy} className="btn-secondary px-4">
            {backupBusy ? (backupProgress ?? "Menyiapkan backup…") : "Unduh Backup ZIP Dulu"}
          </button>
          <button
            type="button"
            onClick={() => { setDeleteAllText(""); setShowDeleteAll(true); }}
            className="btn-danger px-4"
          >
            Hapus Semua Temuan…
          </button>
        </div>
      </section>

      {showDeleteAll && (
        <div className="fixed inset-0 z-[120] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Hapus semua temuan">
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!deleteAllBusy) setShowDeleteAll(false); }} />
          <div className="flex min-h-full items-center justify-center p-4">
            <form
              onSubmit={submitDeleteAll}
              className="relative w-full max-w-md rounded-xl border border-red-200 bg-surface p-6 shadow-pop"
            >
              <h3 className="text-lg font-bold text-red-700">Hapus Semua Temuan?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Seluruh temuan aktif beserta action plan-nya akan diarsipkan dan tidak lagi tampil di daftar utama.
                Tindakan ini tercatat di audit trail. Temuan masih dapat dipulihkan satu per satu dari tampilan arsip oleh Admin.
              </p>
              <label htmlFor="delete-all-confirm" className="field-label mt-4">
                Ketik <strong className="text-red-700">HAPUS SEMUA</strong> untuk konfirmasi
              </label>
              <input
                id="delete-all-confirm"
                className="field"
                autoComplete="off"
                placeholder="HAPUS SEMUA"
                value={deleteAllText}
                onChange={(e) => setDeleteAllText(e.target.value)}
              />
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={deleteAllBusy} onClick={() => setShowDeleteAll(false)} className="btn-secondary px-5">Batal</button>
                <button type="submit" disabled={deleteAllText.trim() !== "HAPUS SEMUA" || deleteAllBusy} className="btn-danger px-5">
                  {deleteAllBusy ? "Mengarsipkan…" : "Ya, Arsipkan Semua"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetLink && (
        <div className="fixed inset-0 z-[120] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Tautan reset password">
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => setResetLink(null)} />
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative w-full max-w-md rounded-xl border border-teal-200 bg-surface p-6 shadow-pop">
              <h3 className="text-lg font-bold text-slate-900">Tautan Reset Password — {resetLink.nama}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Bagikan tautan ini lewat kanal tepercaya milik Anda. Tautan hanya berlaku satu kali sampai{" "}
                <strong className="text-teal-800">{new Date(resetLink.expiresAt).toLocaleString("id-ID")}</strong> dan hanya ditampilkan sekali di sini.
              </p>
              <label htmlFor="reset-link-url" className="field-label mt-4">Tautan Reset</label>
              <input
                id="reset-link-url"
                readOnly
                className="field font-mono text-xs"
                value={resetLink.url}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  className="btn-primary px-5"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(resetLink.url);
                      setResetCopied(true);
                      notify.success("Tautan reset disalin");
                    } catch {
                      notify.info("Salin tautan secara manual dari kotak di atas");
                    }
                  }}
                >
                  {resetCopied ? "Disalin" : "Salin Tautan"}
                </button>
                <button type="button" onClick={() => setResetLink(null)} className="btn-secondary px-5">Tutup</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={assignConfirmOpen}
        title="Tetapkan PIC Massal"
        message={`Tetapkan ${unassignedCount ?? 0} action plan yang belum ditentukan kepada ${users.find((u) => u.id === assignPicId)?.nama ?? "PIC terpilih"}? PIC tersebut akan menerima notifikasi penugasan.`}
        confirmLabel="Ya, Tetapkan"
        tone="primary"
        busy={assignBusy}
        onCancel={() => { if (!assignBusy) setAssignConfirmOpen(false); }}
        onConfirm={confirmReassign}
      />

      <ConfirmDialog
        open={toggleTarget !== null}
        title={toggleTarget?.is_active === 1 ? "Nonaktifkan Pengguna" : "Aktifkan Pengguna"}
        message={
          toggleTarget
            ? toggleTarget.is_active === 1
              ? `Nonaktifkan akun ${toggleTarget.nama}? Pengguna ini tidak dapat login hingga diaktifkan kembali.`
              : `Aktifkan kembali akun ${toggleTarget.nama}? Pengguna ini dapat login lagi.`
            : ""
        }
        confirmLabel={toggleTarget?.is_active === 1 ? "Ya, Nonaktifkan" : "Ya, Aktifkan"}
        tone={toggleTarget?.is_active === 1 ? "danger" : "primary"}
        busy={toggleBusy}
        onCancel={() => { if (!toggleBusy) setToggleTarget(null); }}
        onConfirm={confirmToggle}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Hapus Bukti Permanen"
        message={deleteTarget ? `Hapus bukti "${deleteTarget.file_name}" secara permanen dari penyimpanan OneDrive?` : ""}
        confirmLabel="Hapus Bukti"
        tone="danger"
        busy={evidenceBusy !== null}
        onCancel={() => { if (!evidenceBusy) setDeleteTarget(null); }}
        onConfirm={confirmDeleteEvidence}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        title="Hapus Bukti Terpilih"
        message={`Hapus ${selectedIds.size} bukti yang sudah berhasil diunduh ke ZIP ini secara permanen dari penyimpanan OneDrive? Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel={`Hapus ${selectedIds.size} Bukti`}
        tone="danger"
        busy={bulkBusy}
        onCancel={() => { if (!bulkBusy) setBulkDeleteOpen(false); }}
        onConfirm={confirmBulkDelete}
      />
    </div>
  );
}
