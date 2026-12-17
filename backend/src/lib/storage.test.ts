import assert from "node:assert/strict";
import test from "node:test";
import { getEvidenceStorage } from "./storage.ts";

function fakeBucket() {
  const objects = new Map<string, { body: string; type?: string }>();
  const bucket = {
    put: async (key: string, body: any, opts?: { httpMetadata?: { contentType?: string } }) => {
      objects.set(key, { body: String(body), type: opts?.httpMetadata?.contentType });
    },
    get: async (key: string) => {
      const o = objects.get(key);
      if (!o) return null;
      return { body: o.body, httpMetadata: { contentType: o.type } };
    },
    delete: async (key: string) => { objects.delete(key); },
  } as unknown as R2Bucket;
  return { bucket, objects };
}

const OD_ENV = {
  STORAGE_PROVIDER: "onedrive",
  ONEDRIVE_TENANT_ID: "tenant-test",
  ONEDRIVE_CLIENT_ID: "client-test",
  ONEDRIVE_CLIENT_SECRET: "secret-test",
  ONEDRIVE_DRIVE_ID: "drive-test",
  ONEDRIVE_FOLDER: "IA-DS/evidence",
};

function mockGraph(handlers: Record<string, (url: string, init: RequestInit) => { status: number; body?: string; headers?: Record<string, string> }>) {
  const calls: { method: string; url: string }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ method: init.method || "GET", url: u });
    const key = Object.keys(handlers).find((k) => {
      const [maybeMethod, ...rest] = k.split(" ");
      const hasMethod = rest.length > 0;
      const needle = hasMethod ? rest.join(" ") : k;
      return u.includes(needle) && (!hasMethod || (init.method || "GET") === maybeMethod);
    });
    const h = (key ? handlers[key] : undefined)?.(u, init) ?? { status: 404 };
    return {
      ok: h.status >= 200 && h.status < 300,
      status: h.status,
      headers: new Headers(h.headers ?? {}),
      json: async () => JSON.parse(h.body ?? "{}"),
      text: async () => h.body ?? "",
      body: h.body ? new ReadableStream() : undefined,
    } as unknown as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test("default r2: put/get/delete lewat bucket lokal", async () => {
  const { bucket, objects } = fakeBucket();
  const storage = getEvidenceStorage({ EVIDENCE_BUCKET: bucket });
  await storage.put("evidence/a/b/c.png", "isi-bukti", "image/png");
  assert.deepEqual(objects.get("evidence/a/b/c.png"), { body: "isi-bukti", type: "image/png" });
  const got = await storage.get("evidence/a/b/c.png");
  assert.equal(got?.contentType, "image/png");
  await storage.delete("evidence/a/b/c.png");
  assert.equal(objects.size, 0);
  assert.equal(await storage.get("evidence/a/b/c.png"), null);
});

test("tanpa konfigurasi penyimpanan: melempar pesan jelas", () => {
  assert.throws(() => getEvidenceStorage({}), /Penyimpanan bukti belum dikonfigurasi/);
});

test("onedrive tanpa kredensial lengkap: menyebut kunci yang hilang", () => {
  assert.throws(
    () => getEvidenceStorage({ STORAGE_PROVIDER: "onedrive", ONEDRIVE_TENANT_ID: "t" }),
    /ONEDRIVE_CLIENT_ID, ONEDRIVE_CLIENT_SECRET, ONEDRIVE_DRIVE_ID/
  );
});

test("onedrive: token di-cache, upload ke path folder, unduh, hapus via item id", async () => {
  const { calls, restore } = mockGraph({
    "login.microsoftonline.com": () => ({ status: 200, body: JSON.stringify({ access_token: "tok-1", expires_in: 3600 }) }),
    "PUT root:/IA-DS/evidence/evidence/f1/p1/a.png:/content": () => ({ status: 201, body: "{}" }),
    "GET root:/IA-DS/evidence/evidence/f1/p1/a.png:/content": () => ({ status: 200, body: "isi", headers: { "content-type": "image/png" } }),
    "GET root:/IA-DS/evidence/evidence/f1/p1/hapus.png": () => ({ status: 200, body: JSON.stringify({ id: "item-9" }) }),
    "DELETE items/item-9": () => ({ status: 204 }),
    "GET root:/IA-DS/evidence/evidence/f1/p1/hilang.png:/content": () => ({ status: 404 }),
  });
  try {
    const storage = getEvidenceStorage({ ...OD_ENV, ONEDRIVE_TENANT_ID: "tenant-cache" });
    await storage.put("evidence/f1/p1/a.png", new TextEncoder().encode("isi").buffer, "image/png");
    const got = await storage.get("evidence/f1/p1/a.png");
    assert.ok(got);
    assert.equal(got?.contentType, "image/png");
    await storage.delete("evidence/f1/p1/hapus.png");
    assert.equal(await storage.get("evidence/f1/p1/hilang.png"), null);
    const tokenCalls = calls.filter((c) => c.url.includes("login.microsoftonline.com"));
    assert.equal(tokenCalls.length, 1, "token Graph harus di-cache antar operasi");
    const putCall = calls.find((c) => c.method === "PUT");
    assert.match(putCall!.url, /drives\/drive-test\/root:\/IA-DS\/evidence\/evidence\/f1\/p1\/a\.png:\/content/);
    assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/items/item-9")));
  } finally {
    restore();
  }
});
