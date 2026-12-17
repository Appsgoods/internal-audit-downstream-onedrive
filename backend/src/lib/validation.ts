export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_MEDIA_UPLOAD_BYTES = 100 * 1024 * 1024;

type UploadRule = {
  ext: string;
  signatures: Array<(bytes: Uint8Array) => boolean>;
  maxBytes?: number;
  extensions?: string[];
};

const ALLOWED_UPLOADS: Record<string, UploadRule> = {
  "application/pdf": { ext: "pdf", signatures: [(b) => startsWithAscii(b, "%PDF-")] },
  "image/jpeg": { ext: "jpg", signatures: [(b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], extensions: ["jpg", "jpeg"] },
  "image/png": { ext: "png", signatures: [(b) => b[0] === 0x89 && startsWithAscii(b.slice(1, 4), "PNG")] },
  "image/webp": { ext: "webp", signatures: [(b) => startsWithAscii(b.slice(0, 4), "RIFF") && startsWithAscii(b.slice(8, 12), "WEBP")] },
  "application/msword": { ext: "doc", signatures: [(b) => isOle(b)] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", signatures: [(b) => isZip(b)] },
  "application/vnd.ms-excel": { ext: "xls", signatures: [(b) => isOle(b)] },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", signatures: [(b) => isZip(b)] },
  "application/vnd.ms-powerpoint": { ext: "ppt", signatures: [(b) => isOle(b)] },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: "pptx", signatures: [(b) => isZip(b)] },
  // Video & rekaman suara: batas lebih besar karena ukuran file media jauh lebih besar dari dokumen.
  "video/mp4": { ext: "mp4", signatures: [(b) => startsWithAscii(b.slice(4, 8), "ftyp")], maxBytes: MAX_MEDIA_UPLOAD_BYTES, extensions: ["mp4", "m4v"] },
  "video/webm": { ext: "webm", signatures: [(b) => isWebm(b)], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "video/quicktime": { ext: "mov", signatures: [(b) => startsWithAscii(b.slice(4, 8), "ftyp") || startsWithAscii(b.slice(4, 12), "moov") || startsWithAscii(b.slice(4, 8), "mdat")], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/mpeg": { ext: "mp3", signatures: [(b) => startsWithAscii(b.slice(0, 3), "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/wav": { ext: "wav", signatures: [(b) => startsWithAscii(b.slice(0, 4), "RIFF") && startsWithAscii(b.slice(8, 12), "WAVE")], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/x-wav": { ext: "wav", signatures: [(b) => startsWithAscii(b.slice(0, 4), "RIFF") && startsWithAscii(b.slice(8, 12), "WAVE")], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/mp4": { ext: "m4a", signatures: [(b) => startsWithAscii(b.slice(4, 8), "ftyp")], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/x-m4a": { ext: "m4a", signatures: [(b) => startsWithAscii(b.slice(4, 8), "ftyp")], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/webm": { ext: "webm", signatures: [(b) => isWebm(b)], maxBytes: MAX_MEDIA_UPLOAD_BYTES },
  "audio/ogg": { ext: "ogg", signatures: [(b) => startsWithAscii(b.slice(0, 4), "OggS")], maxBytes: MAX_MEDIA_UPLOAD_BYTES, extensions: ["ogg", "oga", "opus"] },
};

export const ALLOWED_MIME = Object.keys(ALLOWED_UPLOADS);

function startsWithAscii(bytes: Uint8Array, text: string) {
  for (let i = 0; i < text.length; i++) {
    if (bytes[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}
function isZip(bytes: Uint8Array) {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
    && (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
}
function isOle(bytes: Uint8Array) {
  return bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
    && bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;
}
function isWebm(bytes: Uint8Array) {
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
}
function formatMegabytes(bytes: number) {
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

export function validateUpload(contentType: string | null, size: number): string | null {
  if (!contentType) return "Tipe file tidak dikenali";
  const rule = ALLOWED_UPLOADS[contentType];
  if (!rule) {
    return "Hanya file PDF, Excel, Word, PPT, Gambar, Video (MP4/WebM/MOV), atau Rekaman Audio (MP3/WAV/M4A/OGG) yang diizinkan";
  }
  if (!Number.isFinite(size) || size <= 0) return "File kosong atau ukuran file tidak valid";
  const maxBytes = rule.maxBytes ?? MAX_UPLOAD_BYTES;
  if (size > maxBytes) return `Ukuran file maksimal ${formatMegabytes(maxBytes)}`;
  return null;
}

export function validateUploadFileName(name: string, contentType: string): string | null {
  const safe = name.trim();
  if (!safe) return "Nama file tidak valid";
  if (safe.length > 255) return "Nama file terlalu panjang";
  if (safe.includes("/") || safe.includes("\\") || safe.includes("\0")) return "Nama file tidak valid";
  const ext = safe.includes(".") ? safe.split(".").pop()?.toLowerCase() || "" : "";
  const rule = ALLOWED_UPLOADS[contentType];
  if (!rule || !ext) return "Ekstensi file tidak diizinkan";
  const allowedExts = rule.extensions ?? [rule.ext];
  if (!allowedExts.includes(ext)) return "Ekstensi file tidak sesuai tipe file";
  return null;
}

export async function validateUploadSignature(file: File, contentType: string): Promise<string | null> {
  const rule = ALLOWED_UPLOADS[contentType];
  if (!rule) return "Tipe file tidak diizinkan";
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (head.length < 4) return "Konten file tidak valid";
  // Beberapa signature media (ftyp, WAVE, OggS, ID3) butuh byte ke-8..12.
  if (head.length < 12) {
    const extended = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (extended.length > head.length) head.set(extended.subarray(0, Math.min(16, extended.length)), 0);
  }
  const ok = rule.signatures.some((fn) => fn(head));
  if (!ok) return "Konten file tidak sesuai dengan tipe yang diizinkan";
  return null;
}

export function getSafeUploadExtension(contentType: string, fileName: string): string {
  const ext = fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() || "" : "";
  const rule = ALLOWED_UPLOADS[contentType];
  if (rule?.extensions?.includes(ext)) return ext;
  return rule?.ext || "bin";
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[\r\n"\\;]/g, "_").slice(0, 255) || "evidence";
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}