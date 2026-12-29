import { FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, apiDownload, apiFetchBlob, apiUpload } from "../lib/api";
import { waktuRelatif } from "../lib/format";
import { useFocusTrap } from "../lib/focusTrap";
import { usePicPresence } from "../lib/presence";
import { emitNotificationsChanged, notify } from "../lib/toast";
import type { ActionPlan, Comment, Finding, FindingVersion, User, VersionChange } from "../types";
import ConfirmDialog from "./ConfirmDialog";
import StatusPill from "./StatusPill";
import AppIcon from "./icons";

const PRIORITY: Record<string, { desc: string }> = {
  Tinggi: {
    desc: "Perlu tindak lanjut segera. Berpotensi berdampak signifikan pada operasional, kepatuhan, atau keuangan.",
  },
  Sedang: {
    desc: "Ditindaklanjuti sesuai target yang disepakati tanpa mengabaikan risiko yang ada.",
  },
  Rendah: {
    desc: "Dapat dijadwalkan pada siklus perbaikan berikutnya.",
  },
};

const STATUS_HELP: Record<string, string> = {
  Open: "Temuan baru dibuat dan menunggu PIC memulai tindak lanjut.",
  "In Progress": "PIC sedang mengerjakan tindak lanjut.",
  "Menunggu Verifikasi": "PIC telah mengirim tindak lanjut; menunggu verifikasi Auditor/Admin.",
  "Perlu Perbaikan": "Tindak lanjut dikembalikan untuk diperbaiki PIC.",
  Closed: "Temuan telah diverifikasi dan ditutup.",
};

const ACTIVITY_LABEL: Record<string, string> = {
  FINDING_CREATE: "Temuan dibuat",
  FINDING_EDIT: "Temuan diperbarui",
  FINDING_VERIFY: "Temuan diverifikasi",
  FINDING_CLOSE: "Temuan ditutup",
  FINDING_REVISION: "Revisi diminta",
  FINDING_RESTORE_VERSION: "Versi dipulihkan",
  PIC_PROGRESS: "PIC memproses",
  PIC_SUBMIT: "PIC minta verifikasi",
  AUDITOR_VERIFY: "Auditor verifikasi",
  AUDITOR_RETURN: "Auditor kembalikan",
  AUDITOR_EDIT: "Auditor edit",
  ADMIN_VERIFY: "Super Admin verifikasi",
  ADMIN_RETURN: "Super Admin kembalikan",
  ADMIN_EDIT: "Super Admin mengubah",
  EVIDENCE_UPLOAD: "Bukti diunggah",
  EVIDENCE_DELETE: "Bukti dihapus",
  PLAN_CREATED: "Action Plan dibuat",
  PLAN_UPDATED: "Action Plan diperbarui",
  PLAN_ARCHIVED: "Action Plan dihapus",
};

/** Thumbnail bukti gambar yang diambil lewat API terautentikasi (objek dibersihkan saat unmount). */
function EvidenceThumb({ evidenceId, fileName }: { evidenceId: string; fileName: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    apiFetchBlob(`/api/evidence/${evidenceId}`)
      .then((b) => { if (cancelled) return; objectUrl = URL.createObjectURL(b); setUrl(objectUrl); })
      .catch(() => { /* thumbnail bersifat opsional */ });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [evidenceId]);
  if (!url) return null;
  return <img src={url} alt={fileName} loading="lazy" className="h-11 w-11 shrink-0 rounded-lg border border-slate-900/10 object-cover" />;
}

function EvidencePreview({ evidenceId, fileName, contentType }: { evidenceId: string; fileName: string; contentType?: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    apiFetchBlob(`/api/evidence/${evidenceId}`)
      .then((b) => { if (cancelled) return; objectUrl = URL.createObjectURL(b); setUrl(objectUrl); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [evidenceId]);
  if (failed) return <p className="p-6 text-center text-sm text-slate-500">Pratinjau gagal dimuat. Gunakan tombol Unduh untuk membuka berkas.</p>;
  if (!url) return <div className="p-10 text-center text-sm text-slate-500">Memuat pratinjau…</div>;
  if (contentType?.startsWith("image/")) return <img src={url} alt={fileName} className="max-h-[65vh] w-full object-contain" />;
  if (contentType?.startsWith("video/")) return <video src={url} controls className="max-h-[65vh] w-full" />;
  if (contentType?.startsWith("audio/")) return <div className="p-6"><audio src={url} controls className="w-full" /></div>;
  if (contentType === "application/pdf") return <iframe src={url} title={fileName} className="h-[65vh] w-full bg-white" />;
  return <p className="p-6 text-center text-sm text-slate-500">Pratinjau tidak tersedia untuk jenis berkas ini. Gunakan tombol Unduh untuk membuka berkas.</p>;
}

function activityDotClass(type: string): string {
  if (type.startsWith("PIC_")) return "border-cyan-200 bg-cyan-500";
  if (type.startsWith("AUDITOR_")) return "border-violet-200 bg-violet-500";
  if (type.startsWith("EVIDENCE_")) return "border-amber-200 bg-amber-500";
  return "border-teal-200 bg-teal-500";
}

const AVATAR_COLORS = [
  "border-teal-200 bg-teal-100 text-teal-800",
  "border-violet-200 bg-violet-100 text-violet-800",
  "border-blue-200 bg-blue-100 text-blue-800",
  "border-rose-200 bg-rose-100 text-rose-800",
  "border-emerald-200 bg-emerald-100 text-emerald-800",
  "border-amber-200 bg-amber-100 text-amber-800",
];

/** Warna avatar deterministik dari nama — pengguna berbeda mudah dibedakan sekilas di diskusi. */
function avatarColorClass(nama: string): string {
  let h = 0;
  for (const ch of nama) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

const REVISION_TEMPLATES = [
  "Bukti belum jelas / belum menunjukkan hasil yang diharapkan.",
  "Target belum tercapai — mohon lengkapi tindak lanjut dan bukti pendukungnya.",
  "Lampirkan bukti sebelum–sesudah pengerjaan.",
  "Sesuaikan dengan catatan diskusi, lalu kirim ulang untuk verifikasi.",
];

function fmtDate(value?: string | null) {
  return value ? new Date(value).toLocaleString("id-ID") : "-";
}

export default function FindingDetail({ findingId, user, onClose }: { findingId: string; user: User; onClose: () => void; }) {
  const [finding, setFinding] = useState<Finding | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [versions, setVersions] = useState<FindingVersion[]>([]);
  const { onlineById, loaded: presenceLoaded } = usePicPresence(user.role !== "PIC");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newComment, setNewComment] = useState(() => { try { return localStorage.getItem(`ia_ds_comment_draft_${findingId}`) || ""; } catch { return ""; } });
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [dragPlanId, setDragPlanId] = useState<string | null>(null);

  // Draft komentar baru tersimpan lokal agar tidak hilang saat detail tertutup.
  useEffect(() => {
    if (editingCommentId) return;
    try {
      const key = `ia_ds_comment_draft_${findingId}`;
      if (newComment) localStorage.setItem(key, newComment); else localStorage.removeItem(key);
    } catch { /* penyimpanan lokal tidak tersedia */ }
  }, [newComment, editingCommentId, findingId]);
  const [discussionOpen, setDiscussionOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState<string | null>(null);
  const [previewEv, setPreviewEv] = useState<{ id: string; fileName: string; contentType?: string | null } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const returnModalRef = useRef<HTMLDivElement>(null);
  const planModalRef = useRef<HTMLFormElement>(null);
  const splitModalRef = useRef<HTMLFormElement>(null);

  async function salinTautan() {
    try {
      // Bangun deep-link eksplisit: URL saat ini belum tentu memuat ?open= (detail bisa dibuka dari state lokal daftar).
      const tautan = `${window.location.origin}/findings?open=${encodeURIComponent(findingId)}`;
      await navigator.clipboard.writeText(tautan);
      notify.success("Tautan langsung ke temuan ini disalin");
    } catch {
      notify.error("Gagal menyalin tautan. Salin alamat dari bilah alamat browser.");
    }
  }
  const [activePlanId, setActivePlanId] = useState<string | null>(null);

  const [activityFilter, setActivityFilter] = useState("semua");
  const [showActivities, setShowActivities] = useState(true);
  const [workflowBusy, setWorkflowBusy] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState<string | null>(null);
  const [returnPlanId, setReturnPlanId] = useState<string | null>(null);
  const [planModal, setPlanModal] = useState<null | { mode: "create" } | { mode: "edit"; planId: string; planStatus: string }>(null);
  const [planForm, setPlanForm] = useState({ tindakan: "", pic_id: "", target_tanggal: "", status: "" });
  const [planPics, setPlanPics] = useState<{ id: string; nama: string }[]>([]);
  const [planFormBusy, setPlanFormBusy] = useState(false);
  const [splitPlan, setSplitPlan] = useState<ActionPlan | null>(null);
  const [splitRows, setSplitRows] = useState<{ tindakan: string; jenis: string; pic_id: string; target_tanggal: string }[]>([]);
  const [returnNote, setReturnNote] = useState("");
  const [versionBusy, setVersionBusy] = useState<string | null>(null);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [versionDiffs, setVersionDiffs] = useState<Record<string, VersionChange[]>>({});
  const [kelolaOpen, setKelolaOpen] = useState<Record<string, boolean>>({});
  const [diffBusy, setDiffBusy] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: "danger" | "warning" | "primary";
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useFocusTrap(returnPlanId !== null, returnModalRef);
  useFocusTrap(planModal !== null, planModalRef);
  useFocusTrap(splitPlan !== null, splitModalRef);
  useFocusTrap(previewEv !== null, previewRef);

  const canReview = user.role === "Admin" || user.role === "Auditor";

  const loadSeqRef = useRef(0);

  async function loadData() {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const findingReq = api<{ data: Finding }>(`/api/findings/${findingId}`);
      const commentsReq = api<{ data: Comment[] }>(`/api/comments/${findingId}`);
      const versionsReq = user.role !== "PIC"
        ? api<{ data: FindingVersion[] }>(`/api/findings/${findingId}/versions`).catch(() => ({ data: [] as FindingVersion[] }))
        : Promise.resolve({ data: [] as FindingVersion[] });

      const [findingRes, commentsRes, versionsRes] = await Promise.all([findingReq, commentsReq, versionsReq]);
      if (loadSeqRef.current !== seq) return;
      setFinding(findingRes.data);
      setComments(commentsRes.data || []);
      setVersions(versionsRes.data || []);
      setError(null);
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      setError(e instanceof Error ? e.message : "Gagal memuat detail");
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }

  async function refreshComments() {
    const seq = loadSeqRef.current;
    try {
      const res = await api<{ data: Comment[] }>(`/api/comments/${findingId}`);
      if (loadSeqRef.current !== seq) return;
      const next = res.data || [];
      // Polling tanpa perubahan tidak boleh me-render ulang dialog temuan
      // (DOM besar: diskusi + aktivitas + versi).
      setComments((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    } catch { /* diamkan polling error */ }
  }

  useEffect(() => {
    setActivityFilter("semua");
    setShowActivities(true);
    setFinding(null);
    setComments([]);
    setVersions([]);
    setError(null);
    setNewComment("");
    setEditingCommentId(null);
    setReturnPlanId(null);
    setReturnNote("");
    setConfirmState(null);
    loadData();
  }, [findingId]);

  // Sinkronisasi diskusi lewat polling hemat: tiap 60 detik, hanya saat tab terlihat.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshComments();
    }, 60000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findingId]);

  // Tutup modal teratas atau drawer detail saat menekan Escape.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (confirmState) return;
      if (returnPlanId) {
        if (!planBusy) setReturnPlanId(null);
        return;
      }
      if (discussionOpen) {
        setDiscussionOpen(false);
        return;
      }
      if (previewEv) {
        setPreviewEv(null);
        return;
      }
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmState, returnPlanId, planBusy, workflowBusy, previewEv, onClose]);

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!newComment.trim()) return;
    setSubmitting(true);
    try {
      if (editingCommentId) {
        await api("/api/comments/" + findingId + "/" + editingCommentId, { method: "PATCH", body: JSON.stringify({ content: newComment }) });
        notify.success("Komentar diperbarui");
      } else {
        await api("/api/comments/" + findingId, { method: "POST", body: JSON.stringify({ content: newComment }) });
        notify.success("Komentar terkirim");
      }
      setNewComment("");
      setEditingCommentId(null);
      try { localStorage.removeItem(`ia_ds_comment_draft_${findingId}`); } catch { /* abaikan */ }
      await refreshComments();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal kirim komentar");
    } finally { setSubmitting(false); }
  }

  async function ensurePlanPics() {
    if (planPics.length > 0) return;
    try {
      const res = await api<{ data: { id: string; nama: string }[] }>("/api/findings/pics");
      setPlanPics(res.data || []);
    } catch { /* daftar PIC dimuat ulang saat modal dibuka berikutnya */ }
  }
  function openCreatePlan() {
    setPlanForm({ tindakan: "", pic_id: "", target_tanggal: "", status: "" });
    setPlanModal({ mode: "create" });
    void ensurePlanPics();
  }
  function openEditPlan(ap: ActionPlan) {
    setPlanForm({ tindakan: ap.tindakan, pic_id: ap.pic_id, target_tanggal: ap.target_tanggal, status: ap.status });
    setPlanModal({ mode: "edit", planId: ap.id, planStatus: ap.status });
    void ensurePlanPics();
  }
  async function submitPlanForm(e: FormEvent) {
    e.preventDefault();
    if (!planModal || planFormBusy) return;
    setPlanFormBusy(true);
    try {
      if (planModal.mode === "create") {
        await api(`/api/findings/${findingId}/action-plans`, { method: "POST", body: JSON.stringify(planForm) });
        notify.success("Action Plan ditambahkan");
      } else {
        const editPayload = { tindakan: planForm.tindakan, pic_id: planForm.pic_id, target_tanggal: planForm.target_tanggal };
        await api(`/api/findings/${findingId}/action-plans/${planModal.planId}`, { method: "PATCH", body: JSON.stringify(editPayload) });
        // Super Admin: perubahan status dikirim sebagai PATCH terpisah (backend menolak status+edit sekaligus).
        if (user.role === "Admin" && planForm.status && planForm.status !== planModal.planStatus) {
          await api(`/api/findings/${findingId}/action-plans/${planModal.planId}`, { method: "PATCH", body: JSON.stringify({ status: planForm.status }) });
        }
        notify.success("Action Plan diperbarui");
      }
      setPlanModal(null);
      await loadData();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal menyimpan Action Plan");
    } finally {
      setPlanFormBusy(false);
    }
  }

  function openSplitPlan(ap: ActionPlan) {
    setSplitRows([{ tindakan: ap.tindakan, jenis: ap.jenis || "Korektif", pic_id: ap.pic_id, target_tanggal: ap.target_tanggal }]);
    setSplitPlan(ap);
    void ensurePlanPics();
  }
  async function submitSplit(e: FormEvent) {
    e.preventDefault();
    if (!splitPlan || planFormBusy) return;
    if (splitRows.some((r) => !r.tindakan.trim() || !r.pic_id || !r.target_tanggal)) {
      notify.error("Lengkapi tindakan, PIC, dan target untuk setiap baris pemecahan.");
      return;
    }
    setPlanFormBusy(true);
    try {
      // Atomik di backend: semua baris divalidasi & dibuat dalam satu batch;
      // bila satu baris gagal, tidak ada plan yang terbuat.
      const res = await api<{ message: string }>(`/api/findings/${findingId}/action-plans/split`, {
        method: "POST",
        body: JSON.stringify({ rows: splitRows, original_plan_id: splitPlan.id }),
      });
      notify.success(res.message || "Action Plan baru berhasil dibuat dari pemecahan");
      setSplitPlan(null);
      await loadData();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal memecah Action Plan");
    } finally {
      setPlanFormBusy(false);
    }
  }

  async function updateActionPlan(planId: string, status: string, verification_note?: string) {
    if (planBusy) return;
    setPlanBusy(planId);
    try {
      await api(`/api/findings/${findingId}/action-plans/${planId}`, {
        method: "PATCH",
        body: JSON.stringify({ status, verification_note }),
      });
      notify.success("Action Plan diperbarui");
      emitNotificationsChanged();
      setReturnPlanId(null);
      setReturnNote("");
      await loadData();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memperbarui Action Plan");
    } finally {
      setPlanBusy(null);
    }
  }

  async function runWorkflow(action: "verify" | "close" | "reopen", note?: string) {
    setWorkflowBusy(action);
    try {
      const res = await api<{ message: string }>(`/api/findings/${findingId}/workflow`, {
        method: "POST",
        body: JSON.stringify({ action, note }),
      });
      notify.success(res.message || "Status temuan diperbarui");
      await loadData();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memperbarui status temuan");
    } finally {
      setWorkflowBusy(null);
    }
  }

  function triggerUpload(planId: string) {
    setActivePlanId(planId);
    fileInputRef.current?.click();
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    await uploadEvidenceFiles(activePlanId, files);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function uploadEvidenceFiles(planId: string | null, files: File[]) {
    if (!files.length || !planId) return;
    setUploading(planId);
    let succeeded = 0;
    const failed: string[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress(files.length > 1 ? `${i + 1}/${files.length}` : null);
        // Dokumen/gambar maks. 10MB; video & rekaman audio sampai 100MB (sejalan validasi backend).
        const isMedia = file.type.startsWith("video/") || file.type.startsWith("audio/");
        if (file.size > (isMedia ? 100 : 10) * 1024 * 1024) {
          failed.push(`${file.name} (melebihi batas ukuran)`);
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        formData.append("finding_id", findingId);
        formData.append("action_plan_id", planId);
        try {
          await apiUpload("/api/evidence/upload", formData);
          succeeded += 1;
        } catch {
          failed.push(file.name);
        }
      }
      if (succeeded) await loadData();
      if (succeeded && !failed.length) {
        notify.success(files.length > 1 ? `${succeeded} berkas berhasil diunggah` : "Bukti berhasil diunggah");
      } else if (succeeded) {
        notify.success(`${succeeded} berkas berhasil diunggah, ${failed.length} gagal: ${failed.join(", ")}`);
      } else {
        notify.error(`Semua berkas gagal diunggah: ${failed.join(", ")}`);
      }
      // Bukti terunggah belum memberi tahu Auditor apa pun — PIC wajib menekan
      // Minta Verifikasi. Tawarkan langsung di sini agar tidak terlupa.
      if (succeeded && user.role === "PIC" && planId) {
        const planNow = (finding?.action_plans ?? []).find((pl) => pl.id === planId);
        if (planNow && ["Belum Jalan", "Jalan", "Perlu Perbaikan"].includes(planNow.status)) {
          setConfirmState({
            title: "Minta verifikasi sekarang?",
            message: "Bukti berhasil diunggah, tetapi Auditor belum menerima informasi apa pun. Bila pekerjaan sudah benar-benar selesai, tekan Ya, Minta Verifikasi untuk mengirimnya ke Auditor. Bila belum, tekan Batal — jangan lupa meminta verifikasi setelah semua bukti lengkap.",
            confirmLabel: "Ya, Minta Verifikasi",
            tone: "primary",
            onConfirm: async () => { await updateActionPlan(planId, "Selesai"); },
          });
        }
      }
    } finally {
      setUploading(null);
      setUploadProgress(null);
      setActivePlanId(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function downloadEvidence(evId: string, fileName: string) {
    try {
      await apiDownload(`/api/evidence/${evId}`, fileName || "evidence");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Gagal membuka file. Pastikan Anda memiliki akses.");
    }
  }

  function deleteEvidence(evId: string, fileName: string) {
    setConfirmState({
      title: "Hapus Bukti Permanen",
      message: `Hapus bukti "${fileName}" secara permanen? File akan dihapus dari penyimpanan OneDrive.`,
      confirmLabel: "Hapus Bukti",
      tone: "danger",
      onConfirm: async () => {
        setEvidenceBusy(evId);
        try {
          await api(`/api/evidence/${evId}`, { method: "DELETE" });
          notify.success("Bukti dihapus dan penyimpanan OneDrive dibebaskan");
          await loadData();
        } catch (e) {
          notify.error(e instanceof Error ? e.message : "Gagal menghapus bukti");
        } finally {
          setEvidenceBusy(null);
        }
      },
    });
  }

  async function toggleVersionDiff(versionId: string) {
    if (expandedVersionId === versionId) {
      setExpandedVersionId(null);
      return;
    }
    setExpandedVersionId(versionId);
    if (versionDiffs[versionId]) return;
    setDiffBusy(versionId);
    try {
      const res = await api<{ data: { changes: VersionChange[] } }>(`/api/findings/${findingId}/versions/${versionId}`);
      setVersionDiffs((prev) => ({ ...prev, [versionId]: res.data.changes || [] }));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Gagal memuat perubahan versi");
      setExpandedVersionId(null);
    } finally {
      setDiffBusy(null);
    }
  }

  function restoreVersion(versionId: string) {
    setConfirmState({
      title: "Pulihkan Versi Temuan",
      message: "Pulihkan temuan ke versi ini? Perubahan saat ini akan disimpan sebagai versi baru terlebih dahulu.",
      confirmLabel: "Pulihkan Versi",
      tone: "warning",
      onConfirm: async () => {
        setVersionBusy(versionId);
        try {
          await api(`/api/findings/${findingId}/versions/${versionId}/restore`, { method: "PATCH" });
          notify.success("Versi temuan dipulihkan");
          await loadData();
        } catch (e) {
          notify.error(e instanceof Error ? e.message : "Gagal memulihkan versi");
        } finally {
          setVersionBusy(null);
        }
      },
    });
  }

  const plans = finding?.action_plans ?? [];
  const allVerified = plans.length > 0 && plans.every((p) => p.status === "Terverifikasi");
  const verifiedCount = plans.filter((p) => p.status === "Terverifikasi").length;
  const verifiedPct = plans.length > 0 ? Math.round((verifiedCount / plans.length) * 100) : 0;
  const splitEvidenceCount = splitPlan ? (finding?.evidence_files ?? []).filter((ev) => ev.action_plan_id === splitPlan.id).length : 0;
  const splitWillArchive = Boolean(splitPlan && user.role === "Admin" && splitPlan.status === "Belum Jalan" && splitEvidenceCount === 0);
  const priority = finding ? PRIORITY[finding.prioritas] ?? PRIORITY.Sedang : PRIORITY.Sedang;
  const combinedActivities = [
    ...(finding?.finding_activities ?? []).map((a) => ({
      id: a.id, actor_nama: a.actor_nama, actor_role: a.actor_role,
      activity_type: a.activity_type, detail: a.detail, created_at: a.created_at,
    })),
    ...(finding?.activities ?? []).map((a) => ({
      id: a.id, actor_nama: a.actor_nama, actor_role: a.actor_role,
      activity_type: a.activity_type, detail: a.detail, created_at: a.created_at,
    })),
  ].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const activityTypes = Array.from(new Set(combinedActivities.map((a) => a.activity_type)));
  const shownActivities = activityFilter === "semua"
    ? combinedActivities
    : combinedActivities.filter((a) => a.activity_type === activityFilter);

  return createPortal(
    <>
      <input type="file" ref={fileInputRef} className="hidden" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp4,.webm,.mov,.mp3,.wav,.m4a,.ogg" onChange={handleFileUpload} />

      <div className="detail-print-root fixed inset-0 z-[100] flex flex-col bg-app" role="dialog" aria-modal="true" aria-label="Detail temuan">
        {/* Header layar penuh */}
        <header className="flex flex-shrink-0 items-start justify-between gap-3 border-b border-slate-900/10 bg-slate-900/5 px-4 py-2.5 lg:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold">
              <span className="text-teal-700">{finding?.no_laporan || "MEMUAT..."}</span>
              <span className="text-slate-500">|</span>
              <span className="text-slate-700">{finding?.nama_pt || ""}</span>
            </div>
            <h2 title={finding?.judul || undefined} className="mt-1 line-clamp-2 text-base font-bold leading-tight text-slate-900 lg:text-xl">{finding?.judul}</h2>
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <button onClick={salinTautan} className="btn-secondary px-3.5" title="Salin tautan langsung ke temuan ini">
              <AppIcon name="link" className="h-4 w-4" />
              <span className="hidden sm:inline">Salin Tautan</span>
            </button>
            <button onClick={() => window.print()} className="btn-secondary px-3.5" title="Cetak detail temuan">
              <AppIcon name="printer" className="h-4 w-4" />
              <span className="hidden sm:inline">Cetak</span>
            </button>
            <button onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900/5 text-slate-900 transition-colors hover:bg-slate-900/15" aria-label="Tutup"><AppIcon name="x" className="h-5 w-5" /></button>
          </div>
        </header>

        {/* Sub-navigasi section */}
        <nav aria-label="Bagian detail temuan" className="sticky top-0 z-10 flex shrink-0 gap-2 overflow-x-auto border-b border-slate-900/10 bg-surface px-4 py-1.5 print:hidden lg:px-6">
          {[
            ["Ringkasan", "detail-ringkas"],
            ...(canReview ? [["Verifikasi Temuan", "detail-verifikasi"]] : []),
            ["Action Plan", "detail-actionplan"],
            ["Riwayat", "detail-riwayat"],
            ...(user.role !== "PIC" ? [["Versi", "detail-versi"]] : []),
            [`Diskusi (${comments.length})`, "detail-diskusi"],
          ].map(([label, id]) => (
            <button
              key={id}
              type="button"
              onClick={() => { if (id === "detail-diskusi") { setDiscussionOpen(true); return; } document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); }}
              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-full border border-slate-900/10 bg-slate-900/5 px-4 py-2 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-900/10"
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Isi */}
        <div className="detail-print-area flex-1 overflow-y-auto">
          <div className="mx-auto grid max-w-[1400px] gap-5 p-4 lg:p-6">
            {/* KOLOM KIRI */}
            <div className="space-y-6">
              {loading && !finding ? (
                <div className="space-y-6" aria-busy="true" aria-label="Memuat detail temuan">
                  <div className="h-48 animate-pulse rounded-xl border border-slate-900/10 bg-slate-900/5" />
                  <div className="h-64 animate-pulse rounded-xl border border-slate-900/10 bg-slate-900/5" />
                  <div className="h-40 animate-pulse rounded-xl border border-slate-900/10 bg-slate-900/5" />
                </div>
              ) : error ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
                  <span>{error}</span>
                  <button type="button" onClick={loadData} className="btn-secondary px-4">Coba lagi</button>
                </div>
              ) : finding && (
                <>
                  {/* Ringkasan */}
                  <section id="detail-ringkas" className="scroll-mt-4 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-5">
                    <div className="mb-4 flex flex-wrap items-center gap-2">
                      <StatusPill text={finding.prioritas} kind="prioritas" title={priority.desc} />
                      <StatusPill text={finding.status} title={STATUS_HELP[finding.status] ?? undefined} />
                      {finding.risk_level && (
                        <span className="inline-flex items-center whitespace-nowrap rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
                          Risiko: {finding.risk_level}
                        </span>
                      )}
                    </div>
                    {STATUS_HELP[finding.status] && (
                      <p className="-mt-2 mb-4 text-xs leading-relaxed text-slate-500">
                        <strong className="text-slate-600">Status {finding.status}:</strong> {STATUS_HELP[finding.status]}
                      </p>
                    )}

                    <div className="mt-4 space-y-3 text-sm text-slate-700">
                      <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-900/10 bg-slate-900/[0.05] p-4 lg:grid-cols-3">
                        {[
                          ["No. Laporan", finding.no_laporan],
                          ["Periode", finding.periode],
                          ["Nama PT", finding.nama_pt],
                          ["Tanggal Audit", finding.tanggal_audit || "-"],
                          ["Tipe Risiko", finding.tipe_risiko],
                          ["Nilai Temuan", `Rp ${(finding.nilai_temuan || 0).toLocaleString("id-ID")}`],
                        ].map(([label, value]) => (
                          <div key={label} className="min-w-0">
                            <div className="text-xs font-semibold text-slate-600">{label}</div>
                            <div className="mt-0.5 break-words text-slate-800">{value || "-"}</div>
                          </div>
                        ))}
                      </div>
                      {finding.faktor_penyebab && (
                        <div>
                          <strong className="text-slate-900">Penyebab</strong>
                          <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{finding.faktor_penyebab}</p>
                        </div>
                      )}
                      {finding.indikasi_risiko && (
                        <div>
                          <strong className="text-slate-900">Dampak Risiko</strong>
                          <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{finding.indikasi_risiko}</p>
                        </div>
                      )}
                      {finding.management_response && (
                        <div>
                          <strong className="text-slate-900">Respons Manajemen &amp; Estimasi Penyelesaian</strong>
                          <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{finding.management_response}</p>
                        </div>
                      )}
                      {finding.follow_up_status && (
                        <div>
                          <strong className="text-slate-900">Status Follow-up IA</strong>
                          <p className="mt-1 text-slate-700">{finding.follow_up_status}</p>
                        </div>
                      )}
                      {(finding.department || finding.pic_name || finding.done_date || finding.urutan) && (
                        <p className="text-xs text-slate-500">
                          {[
                            finding.department ? `Departemen: ${finding.department}` : "",
                            finding.pic_name ? `PIC (teks import): ${finding.pic_name}` : "",
                            finding.done_date ? `Selesai: ${finding.done_date}` : "",
                            finding.urutan ? `Urutan: ${finding.urutan}` : "",
                          ].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      <div>
                        <strong className="text-slate-900">Deskripsi Temuan</strong>
                        <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{finding.deskripsi}</p>
                      </div>
                      <div>
                        <strong className="text-slate-900">Action Plan / Rekomendasi</strong>
                        <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{finding.action_plan}</p>
                      </div>
                      {finding.revision_note && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                          <strong className="font-bold">Catatan revisi terakhir:</strong> {finding.revision_note}
                        </div>
                      )}
                      {(finding.verified_at || finding.closed_at) && (
                        <p className="text-xs text-slate-500">
                          {finding.verified_at ? `Diverifikasi: ${fmtDate(finding.verified_at)}${finding.verified_by_nama ? ` oleh ${finding.verified_by_nama}` : ""}` : ""}
                          {finding.closed_at ? ` · Ditutup: ${fmtDate(finding.closed_at)}${finding.closed_by_nama ? ` oleh ${finding.closed_by_nama}` : ""}` : ""}
                        </p>
                      )}
                    </div>
                  </section>

                  {/* Panel alur kerja */}
                  {canReview && (
                    <section id="detail-verifikasi" className="scroll-mt-4 rounded-xl border border-teal-200 bg-teal-50 p-4">
                      <h3 className="text-sm font-bold text-slate-900">Verifikasi Temuan</h3>
                      <p className="mt-1 text-xs text-slate-600">
                        Gunakan panel ini untuk memverifikasi dan menutup temuan, atau menutup secara manual (Admin). Revisi dilakukan per Action Plan lewat tombol Minta Revisi pada kartu plan.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={!allVerified || finding.status === "Closed" || workflowBusy !== null}
                          onClick={() => runWorkflow("verify")}
                          title={!allVerified ? "Semua Action Plan harus Terverifikasi sebelum menutup temuan" : ""}
                          className="btn-success px-4 disabled:cursor-not-allowed"
                        >
                          {workflowBusy === "verify" ? "Memproses..." : "Verifikasi & Tutup"}
                        </button>
                        {user.role === "Admin" && (
                          <button
                            type="button"
                            disabled={workflowBusy !== null || finding.status === "Closed"}
                            onClick={() => setConfirmState({
                              title: "Tutup Temuan Manual",
                              message: "Tutup temuan ini secara manual? Status temuan akan langsung berubah menjadi Closed.",
                              confirmLabel: "Tutup Manual",
                              tone: "warning",
                              onConfirm: () => runWorkflow("close"),
                            })}
                            className="btn-secondary px-4"
                          >
                            {workflowBusy === "close" ? "Memproses..." : "Tutup Manual"}
                          </button>
                        )}
                        {user.role === "Admin" && finding.status === "Closed" && (
                          <button
                            type="button"
                            disabled={workflowBusy !== null}
                            onClick={() => setConfirmState({
                              title: "Buka Kembali Temuan",
                              message: "Buka kembali temuan Closed ini? Status berubah menjadi In Progress dan temuan dapat diedit kembali. Tindakan ini tercatat di riwayat aktivitas.",
                              confirmLabel: "Buka Kembali",
                              tone: "warning",
                              onConfirm: () => runWorkflow("reopen"),
                            })}
                            className="btn-secondary px-4"
                          >
                            {workflowBusy === "reopen" ? "Memproses..." : "Buka Kembali"}
                          </button>
                        )}
                      </div>
                      {!allVerified && finding.status !== "Closed" && (
                        <p className="mt-2 text-xs text-amber-700">
                          Tombol "Verifikasi & Tutup" aktif setelah seluruh {plans.length} Action Plan berstatus Terverifikasi.
                        </p>
                      )}
                      {allVerified && finding.status !== "Closed" && (
                        <p className="mt-2 text-xs text-emerald-700">
                          Seluruh Action Plan sudah Terverifikasi. Klik "Verifikasi &amp; Tutup" untuk menyelesaikan temuan.
                        </p>
                      )}
                    </section>
                  )}

                  {/* Action Plan & bukti */}
                  <section id="detail-actionplan" className="scroll-mt-4 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">PIC, Tindak Lanjut & Bukti</h3>
                      {(user.role === "Admin" || (user.role !== "PIC" && finding.status !== "Closed")) && (
                        <button type="button" onClick={openCreatePlan} className="btn-secondary px-3.5 print:hidden">
                          <AppIcon name="plus" className="h-4 w-4" /> Tambah Action Plan
                        </button>
                      )}
                    </div>
                    {user.role === "PIC" && finding.status !== "Closed" && plans.length > 0 && (
                      <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm leading-relaxed text-teal-900">
                        <strong className="font-bold">Langkah Anda: </strong>
                        Mulai / Proses → Unggah Bukti (dokumen/gambar maks. 10 MB, video/audio maks. 100 MB) → Minta Verifikasi. Setelah itu auditor memeriksa bukti Anda.
                      </div>
                    )}
                    {plans.length > 0 && (
                      <div className="mb-4">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-600">Progress verifikasi</span>
                          <span className="tabular-nums text-slate-500">{verifiedCount} dari {plans.length} action plan terverifikasi</span>
                        </div>
                        <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-900/10" role="progressbar" aria-valuenow={verifiedPct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress verifikasi action plan">
                          <div className="h-full rounded-full bg-teal-600 transition-all duration-500" style={{ width: `${verifiedPct}%` }} />
                        </div>
                      </div>
                    )}
                    {plans.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-slate-600"><AppIcon name="list" className="h-8 w-8 text-slate-500" />Belum ada action plan / PIC untuk temuan ini.</div>
                    ) : (
                      <div className="space-y-3">
                        {plans.map((ap) => (
                          <div
                            key={ap.id}
                            onDragOver={(e) => { e.preventDefault(); setDragPlanId(ap.id); }}
                            onDragLeave={() => setDragPlanId((cur) => (cur === ap.id ? null : cur))}
                            onDrop={(e) => {
                              e.preventDefault();
                              setDragPlanId(null);
                              const dropped = Array.from(e.dataTransfer.files || []);
                              if (dropped.length) void uploadEvidenceFiles(ap.id, dropped);
                            }}
                            onPaste={(e) => {
                              const pasted = Array.from(e.clipboardData?.files || []);
                              if (!pasted.length) return;
                              const tag = (e.target as HTMLElement)?.tagName;
                              if (tag === "INPUT" || tag === "TEXTAREA") return;
                              e.preventDefault();
                              void uploadEvidenceFiles(ap.id, pasted);
                            }}
                            className={`rounded-xl border bg-slate-900/5 p-4 transition-shadow ${dragPlanId === ap.id ? "border-teal-500 shadow-card ring-4 ring-teal-500/20" : "border-slate-900/10"}`}
                          >
                            {dragPlanId === ap.id && (
                              <p className="mb-3 rounded-lg border border-dashed border-teal-500 bg-teal-50 px-3 py-2 text-center text-xs font-bold text-teal-800" aria-live="polite">
                                Lepaskan untuk mengunggah bukti ke action plan ini
                              </p>
                            )}
                            <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                              <div className="min-w-0">
                                <div className="mb-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                                  PIC: {ap.pic_nama}
                                  {presenceLoaded && (
                                    <span
                                      className={`inline-block h-2 w-2 shrink-0 rounded-full ${onlineById[ap.pic_id] ? "bg-emerald-500" : "bg-slate-300"}`}
                                      title={onlineById[ap.pic_id] ? "PIC sedang online" : "PIC sedang offline"}
                                      aria-label={onlineById[ap.pic_id] ? "Online" : "Offline"}
                                    />
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                                  <span>Target: {ap.target_tanggal}</span>
                                  <StatusPill text={ap.status} />
                                </div>
                                <p className="mt-1 text-sm leading-relaxed text-slate-700">{ap.tindakan}</p>
                                {ap.verification_note && <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"><strong className="font-bold">Catatan auditor:</strong> {ap.verification_note}</div>}
                              </div>
                              <div className="flex flex-col gap-1.5 md:items-end">
                                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                                {/* Urutan tombol PIC mengikuti alur kerja: Mulai → Unggah Bukti → Minta Verifikasi */}
                                {finding.status !== "Closed" && user.role === "PIC" && ap.pic_id === user.id && ap.status !== "Jalan" && ["Belum Jalan", "Perlu Perbaikan"].includes(ap.status) && (
                                  <button
                                    type="button"
                                    disabled={planBusy !== null}
                                    onClick={() => updateActionPlan(ap.id, "Jalan")}
                                    className="btn-secondary px-3.5"
                                  >
                                    {planBusy === ap.id ? "Memproses..." : "Mulai / Proses"}
                                  </button>
                                )}
                                {canReview && ap.status === "Selesai" && ap.pic_id !== user.id && (
                                  <button
                                    type="button"
                                    disabled={planBusy !== null}
                                    onClick={() => updateActionPlan(ap.id, "Terverifikasi")}
                                    className="btn-success px-3.5"
                                  >
                                    {planBusy === ap.id ? "Memproses..." : "Verifikasi"}
                                  </button>
                                )}
                                {canReview && ["Selesai", "Terverifikasi"].includes(ap.status) && ap.pic_id !== user.id && (
                                  <button
                                    type="button"
                                    disabled={planBusy !== null}
                                    onClick={() => { setReturnNote(""); setReturnPlanId(ap.id); }}
                                    className="btn-warning px-3.5"
                                  >
                                    Minta Revisi
                                  </button>
                                )}
                                {(user.role === "Admin" || (finding.status !== "Closed" && ap.status !== "Terverifikasi" && (user.role !== "PIC" || ap.pic_id === user.id))) && (
                                  <button
                                    onClick={() => triggerUpload(ap.id)}
                                    disabled={uploading === ap.id}
                                    className="btn-secondary px-4"
                                  >
                                    {uploading === ap.id ? `Mengunggah${uploadProgress ? ` ${uploadProgress}` : ""}...` : "Unggah Bukti"}
                                  </button>
                                )}
                                {user.role === "PIC" && ap.pic_id === user.id && finding.status !== "Closed" && ["Belum Jalan", "Jalan", "Perlu Perbaikan"].includes(ap.status) && (finding.evidence_files ?? []).some((ev) => ev.action_plan_id === ap.id) && (
                                  <span className="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 md:w-auto">
                                    Bukti sudah terunggah — bila pekerjaan benar-benar selesai, tekan Minta Verifikasi agar Auditor mendapat notifikasi.
                                  </span>
                                )}
                                {finding.status !== "Closed" && user.role === "PIC" && ap.pic_id === user.id && ["Belum Jalan", "Jalan", "Perlu Perbaikan"].includes(ap.status) && (
                                  <button
                                    type="button"
                                    disabled={planBusy !== null}
                                    onClick={() => updateActionPlan(ap.id, "Selesai")}
                                    className="btn-primary px-3.5"
                                  >
                                    {planBusy === ap.id ? "Memproses..." : "Minta Verifikasi"}
                                  </button>
                                )}
                                </div>
                                <div className="flex flex-col items-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setKelolaOpen((prev) => ({ ...prev, [ap.id]: !prev[ap.id] }))}
                                    aria-expanded={!!kelolaOpen[ap.id]}
                                    aria-label={kelolaOpen[ap.id] ? "Sembunyikan menu Kelola" : "Tampilkan menu Kelola"}
                                    className="btn-ghost px-2.5"
                                  >
                                    Kelola
                                    <span className={`transition-transform duration-200 ${kelolaOpen[ap.id] ? "rotate-180" : ""}`}><AppIcon name="chevronDown" className="h-4 w-4" /></span>
                                  </button>
                                  {kelolaOpen[ap.id] && (
                                  <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
                                {(user.role === "Admin" || (user.role !== "PIC" && finding.status !== "Closed" && ap.status !== "Terverifikasi")) && (
                                  <button type="button" onClick={() => openEditPlan(ap)} className="btn-secondary px-3.5">
                                    Ubah
                                  </button>
                                )}
                                {(user.role === "Admin" || (user.role !== "PIC" && finding.status !== "Closed" && ap.status !== "Terverifikasi")) && (
                                  <button type="button" onClick={() => openSplitPlan(ap)} className="btn-secondary px-3.5">
                                    Pecah
                                  </button>
                                )}
                                {user.role === "Admin" && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmState({
                                      title: "Hapus Action Plan",
                                      message: `Hapus action plan "${ap.tindakan}"? Action plan akan diarsipkan dan tidak lagi tampil di daftar tindak lanjut.`,
                                      confirmLabel: "Hapus",
                                      tone: "danger",
                                      onConfirm: async () => {
                                        await api(`/api/findings/${findingId}/action-plans/${ap.id}`, { method: "DELETE" });
                                        notify.success("Action Plan dihapus");
                                        await loadData();
                                      },
                                    })}
                                    className="btn-danger px-3.5"
                                  >
                                    Hapus
                                  </button>
                                )}
                                  </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Bukti untuk Action Plan ini */}
                            {(finding.evidence_files ?? []).filter((ev) => (ev as { action_plan_id?: string }).action_plan_id === ap.id).length > 0 && (
                              <div className="mt-3 space-y-2 border-t border-slate-900/10 pt-3">
                                <div className="text-xs font-semibold text-slate-600">Bukti terlampir</div>
                                {(finding.evidence_files ?? [])
                                  .filter((ev) => (ev as { action_plan_id?: string }).action_plan_id === ap.id)
                                  .map((ev) => (
                                    <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-900/10 bg-slate-900/[0.04] p-2.5">
                                      <span className="flex min-w-0 items-center gap-2 text-sm text-slate-700">
                                        {ev.content_type?.startsWith("image/") && <EvidenceThumb evidenceId={ev.id} fileName={ev.file_name} />}
                                        <AppIcon name="paperclip" className="h-4 w-4 shrink-0 text-teal-700" />
                                        <span className="min-w-0">
                                          <span className="block truncate" title={ev.file_name}>{ev.file_name}</span>
                                          <span className="block text-xs text-slate-600">
                                            {fmtDate(ev.created_at)}
                                            {ev.size_bytes ? ` · ${ev.size_bytes >= 1048576 ? `${(ev.size_bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(ev.size_bytes / 1024))} KB`}` : ""}
                                            {ev.uploaded_by_nama ? ` · oleh ${ev.uploaded_by_nama}` : ""}
                                          </span>
                                        </span>
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <button onClick={() => setPreviewEv({ id: ev.id, fileName: ev.file_name, contentType: ev.content_type })} className="btn-primary px-4">Lihat</button>
                                        <button onClick={() => downloadEvidence(ev.id, ev.file_name)} className="btn-secondary px-4">Unduh</button>
                                        {(user.role === "Admin" || (canReview && finding.status !== "Closed" && ap.status !== "Terverifikasi" && ap.status !== "Selesai")) && (
                                          <button
                                            onClick={() => deleteEvidence(ev.id, ev.file_name)}
                                            disabled={evidenceBusy === ev.id}
                                            className="btn-danger px-4"
                                          >
                                            {evidenceBusy === ev.id ? "..." : "Hapus"}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Riwayat */}
                  <section id="detail-riwayat" className="scroll-mt-4 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-5">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">Riwayat Aktivitas</h3>
                      <span className="text-xs text-slate-500">({combinedActivities.length} aktivitas)</span>
                      <div className="ml-auto flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Filter jenis aktivitas"
                          value={activityFilter}
                          onChange={(e) => setActivityFilter(e.target.value)}
                          className="min-h-[44px] rounded-lg border border-slate-900/15 bg-slate-900/[0.05] px-3 py-2 text-sm text-slate-700 focus:outline-none focus:border-teal-600"
                        >
                          <option value="semua">Semua jenis</option>
                          {activityTypes.map((type) => (
                            <option key={type} value={type}>{ACTIVITY_LABEL[type] ?? type.replace(/_/g, " ")}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setShowActivities((v) => !v)}
                          className="btn-secondary px-3.5"
                        >
                          <span className="flex items-center gap-1.5">
                            {showActivities ? "Sembunyikan" : "Tampilkan"}
                            <span className={`transition-transform duration-200 ${showActivities ? "rotate-180" : ""}`}><AppIcon name="chevronDown" className="h-4 w-4" /></span>
                          </span>
                        </button>
                      </div>
                    </div>
                    {!showActivities ? (
                      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-slate-600"><AppIcon name="history" className="h-8 w-8 text-slate-500" />Riwayat aktivitas disembunyikan. Klik "Tampilkan" untuk melihatnya ({shownActivities.length} sesuai filter).</div>
                    ) : combinedActivities.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-slate-600"><AppIcon name="history" className="h-8 w-8 text-slate-500" />Belum ada aktivitas.</div>
                    ) : shownActivities.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-slate-600"><AppIcon name="history" className="h-8 w-8 text-slate-500" />Tidak ada aktivitas untuk jenis ini. Coba filter lain, atau pilih "Semua jenis".</div>
                    ) : (
                      <ol className="relative space-y-3 border-l border-slate-900/10 pl-4">
                        {shownActivities.map((activity) => (
                          <li key={activity.id} className="relative">
                            <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border ${activityDotClass(activity.activity_type)}`} />
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <strong className="text-slate-700">{activity.actor_nama}</strong>
                              <span className="rounded bg-slate-900/10 px-1.5 py-0.5 text-slate-600">{activity.actor_role}</span>
                              <span className="text-teal-700">{ACTIVITY_LABEL[activity.activity_type] ?? activity.activity_type.replace(/_/g, " ")}</span>
                              <time className="ml-auto text-slate-500">{fmtDate(activity.created_at)}</time>
                            </div>
                            {activity.detail && <p className="mt-0.5 text-xs text-slate-600">{activity.detail}</p>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>

                  {/* Versi */}
                  {user.role !== "PIC" && (
                    <section id="detail-versi" className="scroll-mt-4 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-5">
                      <h3 className="text-sm font-bold text-slate-900">Riwayat Versi</h3>
                      <p className="mb-3 text-xs text-slate-500">Snapshot otomatis tersimpan setiap kali temuan diedit. Admin dapat memulihkan versi sebelumnya.</p>
                      {versions.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-slate-600"><AppIcon name="history" className="h-8 w-8 text-slate-500" />Belum ada versi tersimpan.</div>
                      ) : (
                        <div className="divide-y divide-slate-900/10">
                          {versions.map((v) => (
                            <div key={v.id} className="py-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-xs text-slate-900">{v.reason || "Perubahan temuan"}</div>
                                  <div className="text-xs text-slate-500">{fmtDate(v.created_at)} · oleh {v.changed_by_nama || "sistem"}</div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void toggleVersionDiff(v.id)}
                                    disabled={diffBusy === v.id}
                                    aria-expanded={expandedVersionId === v.id}
                                    className="btn-secondary px-4"
                                  >
                                    {diffBusy === v.id ? "Memuat…" : expandedVersionId === v.id ? "Tutup perubahan" : "Lihat perubahan"}
                                  </button>
                                  {user.role === "Admin" && (
                                    <button
                                      type="button"
                                      onClick={() => restoreVersion(v.id)}
                                      disabled={versionBusy === v.id}
                                      className="btn-secondary px-4"
                                    >
                                      {versionBusy === v.id ? "Memulihkan..." : "Pulihkan"}
                                    </button>
                                  )}
                                </div>
                              </div>
                              {expandedVersionId === v.id && (
                                <div className="mt-2 rounded-lg border border-slate-900/10 bg-slate-900/[0.03] p-3" aria-label="Perubahan versi ini">
                                  {diffBusy === v.id ? (
                                    <p className="text-xs text-slate-500">Memuat perubahan…</p>
                                  ) : (versionDiffs[v.id]?.length ?? 0) === 0 ? (
                                    <p className="text-xs text-slate-500">Tidak ada perbedaan pada field yang dapat dipulihkan.</p>
                                  ) : (
                                    <ul className="space-y-2">
                                      {(versionDiffs[v.id] ?? []).map((chg) => (
                                        <li key={chg.field} className="text-xs">
                                          <span className="font-bold text-slate-900">{chg.label}</span>
                                          <span className="mt-0.5 block text-slate-500">
                                            Saat ini: <span className="text-slate-700 whitespace-pre-wrap break-words">{chg.current}</span>
                                          </span>
                                          <span className="mt-0.5 block text-slate-400">
                                            Versi ini: <span className="text-teal-700 whitespace-pre-wrap break-words">{chg.version}</span>
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>

            {/* DISKUSI: drawer geser dari kanan — dibuka dari tab tepi kanan / chip Diskusi */}
            {!discussionOpen && (
              <button
                type="button"
                onClick={() => setDiscussionOpen(true)}
                aria-expanded={false}
                aria-label={`Buka diskusi, ${comments.length} komentar`}
                className="fixed right-0 top-1/2 z-[80] flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-l-2xl bg-gradient-to-b from-teal-600 to-emerald-600 px-2 py-3 text-white shadow-glow transition-transform duration-200 hover:-translate-x-0.5 print:hidden"
              >
                <AppIcon name="chat" className="h-5 w-5" />
                <span className="[writing-mode:vertical-rl] text-[11px] font-bold uppercase tracking-widest">Diskusi</span>
                <span className="rounded-full bg-white/25 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">{comments.length}</span>
              </button>
            )}
            {discussionOpen && (
              <div className="fixed inset-0 z-[85] bg-slate-900/40 lg:hidden" onClick={() => setDiscussionOpen(false)} aria-hidden="true" />
            )}
            <aside
              id="detail-diskusi"
              aria-hidden={!discussionOpen}
              className={`fixed inset-y-0 right-0 z-[90] flex w-[min(92vw,420px)] flex-col border-l border-slate-900/10 bg-surface shadow-pop transition-transform duration-300 print:hidden ${discussionOpen ? "translate-x-0" : "pointer-events-none translate-x-full"}`}
            >
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-shrink-0 items-center justify-between border-b border-slate-900/10 bg-slate-900/5 px-4 py-3">
                  <h3 className="text-sm font-bold text-slate-900">Diskusi Temuan</h3>
                  <span className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600">{comments.length} komentar</span>
                    <button
                      type="button"
                      onClick={() => setDiscussionOpen(false)}
                      aria-label="Tutup diskusi"
                      className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-900/10 bg-slate-900/5 text-slate-700 transition-colors hover:bg-slate-900/10"
                    >
                      <AppIcon name="x" className="h-5 w-5" />
                    </button>
                  </span>
                </div>

                <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex-1 space-y-3 overflow-y-auto p-4 print:overflow-visible">
                  {comments.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-slate-600"><AppIcon name="fileText" className="h-8 w-8 text-slate-500" />Belum ada komentar. Mulai diskusi di bawah.</div>
                  ) : (
                    comments.map((c) => (
                      <div key={c.id} className={`flex gap-3 ${c.user_id === user.id ? "flex-row-reverse" : ""}`}>
                        <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border text-xs font-bold ${avatarColorClass(c.nama)}`}>
                          {c.nama.charAt(0).toUpperCase()}
                        </div>
                        <div className={`min-w-0 flex-1 rounded-xl border p-3 ${c.user_id === user.id ? "rounded-tr-sm border-teal-200 bg-teal-50" : "rounded-tl-sm border-slate-900/10 bg-slate-900/5"}`}>
                          <div className="mb-1 flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-slate-700">{c.nama}</span>
                            <span className="rounded bg-slate-900/10 px-1.5 py-0.5 text-xs uppercase text-slate-600">{c.role}</span>
                            <span className="ml-auto text-xs text-slate-500" title={fmtDate(c.created_at)}>{waktuRelatif(c.created_at)}</span>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{c.content}</p>
                          {c.edited_at && <span className="text-xs text-slate-500"> • diedit</span>}
                          <div className="mt-1.5 flex gap-3">
                            {(c.user_id === user.id || user.role === "Admin") && (
                              <button type="button" onClick={() => { setEditingCommentId(c.id); setNewComment(c.content); }} className="inline-flex min-h-[44px] items-center px-3 text-sm font-bold text-amber-700">Edit</button>
                            )}
                            {(c.user_id === user.id || user.role === "Admin" || user.role === "Auditor") && (
                              <button
                                type="button"
                                onClick={() => setConfirmState({
                                  title: "Hapus Komentar",
                                  message: "Hapus komentar ini dari diskusi? Riwayat audit tetap disimpan.",
                                  confirmLabel: "Hapus Komentar",
                                  tone: "danger",
                                  onConfirm: async () => {
                                    try {
                                      await api("/api/comments/" + findingId + "/" + c.id, { method: "DELETE" });
                                      notify.success("Komentar dihapus");
                                      await refreshComments();
                                    } catch (err) {
                                      notify.error(err instanceof Error ? err.message : "Gagal menghapus komentar");
                                    }
                                  },
                                })}
                                className="inline-flex min-h-[44px] items-center px-3 text-sm font-bold text-red-700"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex-shrink-0 border-t border-slate-900/10 bg-app p-3">
                  <form onSubmit={submitComment} className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      maxLength={5000}
                      aria-label={editingCommentId ? "Edit komentar" : "Tulis komentar atau balasan"}
                      placeholder={editingCommentId ? "Edit komentar..." : "Tulis komentar atau balasan..."}
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      className="field flex-1 resize-y"
                    />
                    <button type="submit" disabled={submitting || !newComment.trim()} className="btn-primary px-5">
                      {editingCommentId ? "Simpan" : "Kirim"}
                    </button>
                    {editingCommentId && <button type="button" onClick={() => { setEditingCommentId(null); setNewComment(""); }} className="btn-secondary px-4">Batal</button>}
                  </form>
                </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>

      {/* Pratinjau bukti (inline) */}
      {previewEv && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-4 print:hidden" role="dialog" aria-modal="true" aria-label={`Pratinjau ${previewEv.fileName}`}>
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={() => setPreviewEv(null)} />
          <div ref={previewRef} className="relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-900/10 bg-surface shadow-pop">
            <div className="flex items-center justify-between gap-3 border-b border-slate-900/10 px-4 py-3">
              <h3 className="min-w-0 truncate text-sm font-bold text-slate-900" title={previewEv.fileName}>{previewEv.fileName}</h3>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => downloadEvidence(previewEv.id, previewEv.fileName)} className="btn-secondary px-3.5">Unduh</button>
                <button type="button" onClick={() => setPreviewEv(null)} className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900/5 text-slate-900 transition-colors hover:bg-slate-900/15" aria-label="Tutup pratinjau"><AppIcon name="x" className="h-5 w-5" /></button>
              </div>
            </div>
            <div className="overflow-y-auto">
              <EvidencePreview evidenceId={previewEv.id} fileName={previewEv.fileName} contentType={previewEv.contentType} />
            </div>
          </div>
        </div>
      )}

      {/* Modal kembalikan Action Plan */}
      {returnPlanId && (
        <div className="fixed inset-0 z-[120] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Minta Revisi Action Plan">
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!planBusy) setReturnPlanId(null); }} />
          <div className="flex min-h-full items-center justify-center p-4">
          <div ref={returnModalRef} className="relative w-full max-w-lg rounded-xl border border-slate-900/10 bg-surface p-6">
            <h3 className="text-lg font-bold text-slate-900">Minta Revisi Action Plan</h3>
            <p className="mt-1 text-xs text-slate-600">Catatan ini hanya untuk Action Plan ini dan dikirim ke PIC-nya. Action Plan lain yang sudah terverifikasi tidak ikut berubah.</p>
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Template catatan revisi">
              {REVISION_TEMPLATES.map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setReturnNote((prev) => (prev.trim() ? `${prev.trim()} ${tpl}` : tpl))}
                  className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 transition-colors hover:bg-teal-100"
                >
                  {tpl}
                </button>
              ))}
            </div>
            <textarea
              rows={4}
              maxLength={2000}
              autoFocus
              value={returnNote}
              onChange={(e) => setReturnNote(e.target.value)}
              placeholder="Tuliskan catatan perbaikan untuk PIC..."
              className="field mt-3 resize-y"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={planBusy !== null}
                onClick={() => setReturnPlanId(null)}
                className="btn-secondary px-5"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!returnNote.trim() || planBusy !== null}
                onClick={() => updateActionPlan(returnPlanId, "Perlu Perbaikan", returnNote.trim())}
                className="btn-warning px-5"
              >
                {planBusy === returnPlanId ? "Mengirim..." : "Kirim Minta Revisi"}
              </button>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* Modal tambah/ubah Action Plan */}
      {planModal && (
        <div className="fixed inset-0 z-[120] overflow-y-auto" role="dialog" aria-modal="true" aria-label={planModal.mode === "create" ? "Tambah Action Plan" : "Ubah Action Plan"}>
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!planFormBusy) setPlanModal(null); }} />
          <div className="flex min-h-full items-center justify-center p-4">
            <form ref={planModalRef} onSubmit={submitPlanForm} className="relative w-full max-w-lg rounded-xl border border-slate-900/10 bg-surface p-6 shadow-pop">
              <h3 className="text-lg font-bold text-slate-900">{planModal.mode === "create" ? "Tambah Action Plan" : "Ubah Action Plan"}</h3>
              <p className="mt-1 text-xs text-slate-600">
                {planModal.mode === "create"
                  ? "Action plan baru untuk temuan ini. PIC akan menerima notifikasi penugasan."
                  : user.role === "Admin"
                    ? "Ubah data penugasan; Super Admin juga dapat menetapkan status action plan."
                    : "Perubahan data penugasan tidak mengubah status tindak lanjut yang berjalan."}
              </p>
              <div className="mt-4 space-y-4">
                <div>
                  <label htmlFor="plan-tindakan" className="field-label">Tindakan</label>
                  <textarea
                    id="plan-tindakan"
                    required
                    rows={4}
                    maxLength={10000}
                    className="field resize-y"
                    value={planForm.tindakan}
                    onChange={(e) => setPlanForm((f) => ({ ...f, tindakan: e.target.value }))}
                    placeholder="Jelaskan tindakan perbaikan yang harus dilakukan..."
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="plan-pic" className="field-label">PIC (Penanggung Jawab)</label>
                    <select
                      id="plan-pic"
                      required
                      className="field select-chevron"
                      value={planForm.pic_id}
                      onChange={(e) => setPlanForm((f) => ({ ...f, pic_id: e.target.value }))}
                    >
                      <option value="">Pilih PIC...</option>
                      {planPics.map((p) => <option key={p.id} value={p.id}>{p.nama}{presenceLoaded ? (onlineById[p.id] ? " (Online)" : " (Offline)") : ""}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="plan-target" className="field-label">Target Tanggal</label>
                    <input
                      id="plan-target"
                      type="date"
                      required
                      className="field"
                      style={{ colorScheme: "light" }}
                      value={planForm.target_tanggal}
                      onChange={(e) => setPlanForm((f) => ({ ...f, target_tanggal: e.target.value }))}
                    />
                  </div>
                  {user.role === "Admin" && planModal.mode === "edit" && (
                    <div>
                      <label htmlFor="plan-status" className="field-label">Status Action Plan (Super Admin)</label>
                      <select
                        id="plan-status"
                        className="field select-chevron"
                        value={planForm.status}
                        onChange={(e) => setPlanForm((f) => ({ ...f, status: e.target.value }))}
                      >
                        {["Belum Jalan", "Jalan", "Selesai", "Perlu Perbaikan", "Terverifikasi"].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <p className="mt-1 text-xs text-slate-500">Khusus Super Admin: status boleh ditetapkan apa pun. Perubahan status dikirim terpisah setelah data penugasan disimpan.</p>
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={planFormBusy} onClick={() => setPlanModal(null)} className="btn-secondary px-5">Batal</button>
                <button type="submit" disabled={planFormBusy} className="btn-primary px-5">
                  {planFormBusy ? "Menyimpan..." : planModal.mode === "create" ? "Tambah Action Plan" : "Simpan Perubahan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal pecah Action Plan menjadi beberapa plan terpisah */}
      {splitPlan && (
        <div className="fixed inset-0 z-[120] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Pecah Action Plan">
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm" onClick={() => { if (!planFormBusy) setSplitPlan(null); }} />
          <div className="flex min-h-full items-center justify-center p-4">
            <form ref={splitModalRef} onSubmit={submitSplit} className="relative w-full max-w-2xl rounded-xl border border-slate-900/10 bg-surface p-6 shadow-pop">
              <h3 className="text-lg font-bold text-slate-900">Pecah Action Plan</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Buat beberapa action plan terpisah dari plan tergabung ini — masing-masing dengan PIC, target, dan bukti sendiri.
              </p>
              <div className="mt-3 rounded-lg border border-slate-900/10 bg-slate-900/[0.03] p-3 text-xs leading-relaxed text-slate-600">
                <span className="font-semibold text-slate-700">Plan asal:</span> {splitPlan.tindakan} · Status: {splitPlan.status} · Bukti: {splitEvidenceCount} file
                <span className="mt-1 block text-slate-500">
                  {splitWillArchive
                    ? "Plan asal akan diarsipkan otomatis setelah semua plan baru berhasil dibuat."
                    : "Plan asal dipertahankan (sudah ada bukti atau statusnya sudah berjalan/selesai dikirim) — arsipkan manual lewat tombol Hapus bila tidak diperlukan lagi."}
                </span>
              </div>
              <div className="mt-4 space-y-3">
                {splitRows.map((row, idx) => (
                  <div key={idx} className="grid gap-3 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-3 md:grid-cols-2">
                    <div className="md:col-span-2">
                      <label htmlFor={`split-tindakan-${idx}`} className="field-label">Tindakan #{idx + 1}</label>
                      <textarea
                        id={`split-tindakan-${idx}`}
                        required
                        rows={2}
                        maxLength={10000}
                        className="field resize-y"
                        value={row.tindakan}
                        onChange={(e) => setSplitRows((ps) => ps.map((x, i) => (i === idx ? { ...x, tindakan: e.target.value } : x)))}
                      />
                    </div>
                    <div>
                      <label htmlFor={`split-pic-${idx}`} className="field-label">PIC</label>
                      <select
                        id={`split-pic-${idx}`}
                        required
                        className="field select-chevron"
                        value={row.pic_id}
                        onChange={(e) => setSplitRows((ps) => ps.map((x, i) => (i === idx ? { ...x, pic_id: e.target.value } : x)))}
                      >
                        <option value="">Pilih PIC...</option>
                        {planPics.map((p) => <option key={p.id} value={p.id}>{p.nama}{presenceLoaded ? (onlineById[p.id] ? " (Online)" : " (Offline)") : ""}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`split-target-${idx}`} className="field-label">Target Tanggal</label>
                      <input
                        id={`split-target-${idx}`}
                        type="date"
                        required
                        className="field"
                        style={{ colorScheme: "light" }}
                        value={row.target_tanggal}
                        onChange={(e) => setSplitRows((ps) => ps.map((x, i) => (i === idx ? { ...x, target_tanggal: e.target.value } : x)))}
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        disabled={splitRows.length <= 1}
                        onClick={() => setSplitRows((ps) => ps.filter((_, i) => i !== idx))}
                        className="btn-danger px-4 disabled:pointer-events-none disabled:opacity-50"
                      >
                        Hapus Baris
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={splitRows.length >= 10 || planFormBusy}
                onClick={() => setSplitRows((ps) => [...ps, { tindakan: "", jenis: "Korektif", pic_id: "", target_tanggal: "" }])}
                className="btn-secondary mt-3 px-3.5 disabled:pointer-events-none disabled:opacity-50"
              >
                <AppIcon name="plus" className="h-4 w-4" /> Tambah Baris Action Plan
              </button>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={planFormBusy} onClick={() => setSplitPlan(null)} className="btn-secondary px-5">Batal</button>
                <button type="submit" disabled={planFormBusy} className="btn-primary px-5">
                  {planFormBusy ? "Memecah..." : "Pecah Action Plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal konfirmasi aksi */}
      <ConfirmDialog
        open={confirmState !== null}
        title={confirmState?.title || ""}
        message={confirmState?.message || ""}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        busy={confirmBusy}
        onCancel={() => { if (!confirmBusy) setConfirmState(null); }}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
      />
    </>,
    document.body
  );
}
