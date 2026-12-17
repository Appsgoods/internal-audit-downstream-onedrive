// Pembuat arsip ZIP minimal (metode STORE/tanpa kompresi) untuk unduhan
// backup di browser. ZIP STORE valid untuk semua extractor standar.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();

function dosDateTime(date: Date) {
  const clampedYear = Math.min(2107, Math.max(1980, date.getFullYear()));
  const time = ((date.getHours() || 0) << 11) | ((date.getMinutes() || 0) << 5) | Math.floor((date.getSeconds() || 0) / 2);
  const day = (((clampedYear - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) || 1) << 5) | (date.getDate() || 1);
  return { time, day };
}

export type ZipEntry = { name: string; data: string | Uint8Array; modified?: Date };

export type ZipSource = { name: string; blob: Blob; modified?: Date };

export async function createZipFromBlobs(entries: ZipSource[]): Promise<Blob> {
  const materialized: ZipEntry[] = [];
  for (const entry of entries) {
    materialized.push({ name: entry.name, data: new Uint8Array(await entry.blob.arrayBuffer()), modified: entry.modified });
  }
  return createZip(materialized);
}

export function uniqueZipNames(entries: ZipSource[]): ZipSource[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const count = (seen.get(entry.name) ?? 0) + 1;
    seen.set(entry.name, count);
    if (count === 1) return entry;
    const dot = entry.name.lastIndexOf(".");
    const base = dot > 0 ? entry.name.slice(0, dot) : entry.name;
    const ext = dot > 0 ? entry.name.slice(dot) : "";
    return { ...entry, name: `${base} (${count})${ext}` };
  });
}

function createZip(entries: ZipEntry[]): Blob {
  const encoder = textEncoder;
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const { time, day } = dosDateTime(entry.modified ?? new Date());
    const crc = crc32(dataBytes);
    const localOffset = offset;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 filename flag
    local.setUint16(8, 0, true); // method STORE
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, dataBytes.byteLength, true);
    local.setUint32(22, dataBytes.byteLength, true);
    local.setUint16(26, nameBytes.byteLength, true);
    local.setUint16(28, 0, true);
    push(new Uint8Array(local.buffer));
    push(nameBytes);
    push(dataBytes);

    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true); // central directory header
    header.setUint16(4, 20, true); // version made by
    header.setUint16(6, 20, true); // version needed
    header.setUint16(8, 0x0800, true);
    header.setUint16(10, 0, true);
    header.setUint16(12, time, true);
    header.setUint16(14, day, true);
    header.setUint32(16, crc, true);
    header.setUint32(20, dataBytes.byteLength, true);
    header.setUint32(24, dataBytes.byteLength, true);
    header.setUint16(28, nameBytes.byteLength, true);
    header.setUint32(42, localOffset, true);
    central.push(new Uint8Array(header.buffer), nameBytes);
  }

  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const centralStart = offset;
  for (const part of central) push(part);

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));

  return new Blob(chunks as BlobPart[], { type: "application/zip" });
}
