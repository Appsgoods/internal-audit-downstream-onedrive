export type ActionPlanCounts = {
  total: number;
  verified: number | null;
  returned: number | null;
  waiting: number | null;
  in_progress: number | null;
};

/**
 * Menentukan status temuan berdasarkan rekap status Action Plan aktif.
 * Ketika seluruh Action Plan sudah Terverifikasi, status temuan tetap
 * "Menunggu Verifikasi" (kecuali sudah Closed) agar proses verifikasi & penutupan
 * di level temuan dapat dijalankan lewat tombol "Verifikasi & Tutup".
 */
export function deriveFindingStatus(
  counts: ActionPlanCounts | null | undefined,
  currentFindingStatus?: string | null
): string {
  if (counts && counts.total > 0 && (counts.verified ?? 0) === counts.total) {
    return currentFindingStatus === "Closed" ? "Closed" : "Menunggu Verifikasi";
  }
  if ((counts?.returned ?? 0) > 0) return "Perlu Perbaikan";
  if ((counts?.waiting ?? 0) > 0) return "Menunggu Verifikasi";
  if ((counts?.in_progress ?? 0) > 0 || (counts?.verified ?? 0) > 0) return "In Progress";
  return "Open";
}

export type ActionPlanNotificationKind = "SUBMISSION" | "VERIFIED" | "RETURNED" | null;

/**
 * Menentukan jenis notifikasi setelah pembaruan status Action Plan.
 * Perubahan status PIC ke "Jalan" tidak memicu notifikasi apa pun.
 */
export function getActionPlanNotificationKind(
  isPic: boolean,
  nextStatus: string
): ActionPlanNotificationKind {
  if (isPic && nextStatus === "Selesai") return "SUBMISSION";
  if (!isPic && nextStatus === "Terverifikasi") return "VERIFIED";
  if (!isPic && nextStatus === "Perlu Perbaikan") return "RETURNED";
  return null;
}

/**
 * Menentukan apakah Action Plan masih boleh diubah atau diunggah buktinya.
 * Temuan yang sudah Closed harus dibuka kembali lewat alur revisi terlebih dahulu.
 */
export function isFindingLockedForPlanMutation(findingStatus: string | null | undefined): boolean {
  return findingStatus === "Closed";
}

/**
 * Menentukan apakah file bukti boleh dihapus secara permanen.
 * Admin diizinkan membersihkan bukti milik temuan arsip atau sudah Closed untuk kapasitas R2.
 */
export function canDeleteEvidence(
  userRole: string,
  opts: {
    isArchived: boolean;
    findingStatus: string;
    planStatus: string;
  }
): { ok: true } | { ok: false; status: 404 | 409; message: string } {
  // Super Admin (role Admin) boleh menghapus bukti kapan pun untuk koreksi/pembersihan.
  if (userRole === "Admin") return { ok: true };
  if (opts.isArchived) {
    return { ok: false, status: 404, message: "File tidak ditemukan" };
  }
  if (opts.findingStatus !== "Closed" && (opts.planStatus === "Terverifikasi" || opts.planStatus === "Selesai")) {
    return {
      ok: false,
      status: 409,
      message: "Bukti pada Action Plan yang sedang menunggu verifikasi atau sudah terverifikasi tidak dapat dihapus",
    };
  }
  return { ok: true };
}

/**
 * Menentukan apakah file bukti boleh dilihat/diunduh.
 * Sengaja berbeda dari canDeleteEvidence: status plan Selesai/Terverifikasi
 * tidak menghalangi pembacaan, karena bukti yang menunggu verifikasi justru
 * harus dapat dibuka Auditor. Bukti milik temuan/plan yang terarsip hanya
 * dapat dilihat Admin. Batas kepemilikan PIC per Action Plan diperiksa
 * pemanggil secara terpisah.
 */
export function canViewEvidence(
  userRole: string,
  opts: {
    isArchived: boolean;
    findingStatus: string;
    planStatus: string;
  }
): { ok: true } | { ok: false; status: 404 | 409; message: string } {
  if (opts.isArchived) {
    if (userRole === "Admin") return { ok: true };
    return { ok: false, status: 404, message: "File tidak ditemukan" };
  }
  return { ok: true };
}
