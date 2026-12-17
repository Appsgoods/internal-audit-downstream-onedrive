import assert from "node:assert/strict";
import test from "node:test";
import { getEvidenceStorage, ONEDRIVE_REVOKED_MESSAGE } from "./storage.ts";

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

type AuthState = {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  last_error: string | null;
  account_name: string | null;
};

function fakeAuthDb(initial: AuthState | null) {
  const state = initial ? { ...initial } : null;
  const writes: { sql: string; args: any[] }[] = [];
  const db = {
    prepare(sql: string) {
      let args: any[] = [];
      const stmt = {
        bind(...a: any[]) { args = a; return stmt; },
        first: async () => {
          if (sql.includes("FROM onedrive_auth")) return state ? { ...state } : null;
          return null;
        },
        run: async () => {
          writes.push({ sql, args });
          if (!state) return { meta: { changes: 0 } };
          if (sql.includes("access_token = NULL")) {
            state.access_token = null; state.refresh_token = null; state.last_error = args[0];
          } else if (sql.includes("SET access_token = ?")) {
            state.access_token = args[0];
            if (args[1]) state.refresh_token = args[1];
            state.expires_at = args[2];
            state.last_error = null;
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
  return { db, state, writes };
}

const BASE_ENV = {
  STORAGE_PROVIDER: "onedrive",
  ONEDRIVE_TENANT_ID: "tenant-test",
  ONEDRIVE_CLIENT_ID: "client-test",
  ONEDRIVE_FOLDER: "IA-DS/evidence",
};

const FUTURE = new Date(Date.now() + 3600_000).toISOString();
const PAST = new Date(Date.now() - 3600_000).toISOString();

function mockGraph(opts: { token?: { status: number; body: any }; uploadSession?: boolean } = {}) {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: any }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ method: init.method || "GET", url: u, headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
    if (u.includes("login.microsoftonline.com")) {
      const tk = opts.token ?? { status: 200, body: { access_token: "tok-new", refresh_token: "refresh-new", expires_in: 3600 } };
      return { ok: tk.status === 200, status: tk.status, json: async () => tk.body, text: async () => JSON.stringify(tk.body) } as Response;
    }
    if (u.includes("createUploadSession")) {
      return { ok: true, status: 200, json: async () => ({ uploadUrl: "https://upload.example/session-1" }), text: async () => "" } as Response;
    }
    if (u.startsWith("https://upload.example/")) {
      return { ok: true, status: 201, json: async () => ({}), text: async () => "" } as Response;
    }
    if (u.includes("graph.microsoft.com")) {
      return { ok: true, status: 201, json: async () => ({ id: "item-1" }), text: async () => "" } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => "" } as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test("fallback r2 tetap berjalan untuk lokal", async () => {
  const { bucket, objects } = fakeBucket();
  const storage = getEvidenceStorage({ EVIDENCE_BUCKET: bucket });
  await storage.put("evidence/a/b/c.png", "isi", "image/png");
  assert.equal(objects.size, 1);
});

test("onedrive belum dihubungkan: error jelas menyebut Pengaturan Admin", async () => {
  const { db } = fakeAuthDb(null);
  assert.throws(() => getEvidenceStorage({ ...BASE_ENV }), /DB tidak tersedia/);
  const storage = getEvidenceStorage({ ...BASE_ENV, DB: db });
  await assert.rejects(storage.put("evidence/a/b/c.png", new ArrayBuffer(1), "image/png"), new RegExp(ONEDRIVE_REVOKED_MESSAGE.slice(0, 40)));
});

test("access token masih valid: tidak ada panggilan token, PUT ke /me/drive", async () => {
  const { db } = fakeAuthDb({ access_token: "tok-valid", refresh_token: "refresh-1", expires_at: FUTURE, last_error: null, account_name: "iac_02@x" });
  const g = mockGraph();
  try {
    const storage = getEvidenceStorage({ ...BASE_ENV, DB: db });
    await storage.put("evidence/f1/p1/abc.png", new TextEncoder().encode("isi").buffer, "image/png");
    assert.equal(g.calls.filter((c) => c.url.includes("login.microsoftonline.com")).length, 0);
    const put = g.calls.find((c) => c.method === "PUT")!;
    assert.equal(put.url, "https://graph.microsoft.com/v1.0/me/drive/root:/IA-DS/evidence/abc.png:/content");
    assert.equal(put.headers.Authorization, "Bearer tok-valid");
  } finally { g.restore(); }
});

test("token kedaluwarsa: refresh dan refresh_token baru disimpan (rotasi)", async () => {
  const { db, state } = fakeAuthDb({ access_token: "tok-old", refresh_token: "refresh-old", expires_at: PAST, last_error: null, account_name: null });
  const g = mockGraph();
  try {
    const storage = getEvidenceStorage({ ...BASE_ENV, DB: db });
    await storage.put("evidence/f1/p1/abc.png", new ArrayBuffer(4), "image/png");
    assert.equal(state.access_token, "tok-new");
    assert.equal(state.refresh_token, "refresh-new");
    const tokenCall = g.calls.find((c) => c.url.includes("login.microsoftonline.com"))!;
    assert.match(String(tokenCall.body), /grant_type=refresh_token/);
    assert.match(String(tokenCall.body), /refresh_token=refresh-old/);
  } finally { g.restore(); }
});

test("refresh ditolak: token dihapus dari D1 dan error jelas", async () => {
  const { db, state } = fakeAuthDb({ access_token: "tok-old", refresh_token: "refresh-old", expires_at: PAST, last_error: null, account_name: null });
  const g = mockGraph({ token: { status: 400, body: { error: "invalid_grant", error_description: "AADSTS700082: refresh token expired" } } });
  try {
    const storage = getEvidenceStorage({ ...BASE_ENV, DB: db });
    await assert.rejects(storage.put("evidence/f1/p1/abc.png", new ArrayBuffer(4), "image/png"), /invalid_grant/);
    assert.equal(state.refresh_token, null);
    assert.equal(state.access_token, null);
    assert.match(String(state.last_error), /invalid_grant/);
  } finally { g.restore(); }
});

test("berkas >4MB memakai createUploadSession lalu PUT berchunk", async () => {
  const { db } = fakeAuthDb({ access_token: "tok-valid", refresh_token: "r", expires_at: FUTURE, last_error: null, account_name: null });
  const g = mockGraph();
  try {
    const storage = getEvidenceStorage({ ...BASE_ENV, DB: db });
    const big = new Uint8Array(4 * 1024 * 1024 + 1);
    await storage.put("evidence/f1/p1/big.bin", big.buffer, "application/octet-stream");
    assert.ok(g.calls.some((c) => c.url.endsWith("/createUploadSession") && c.method === "POST"));
    const chunk = g.calls.find((c) => c.url.startsWith("https://upload.example/"))!;
    assert.equal(chunk.headers["Content-Range"], `bytes 0-${big.length - 1}/${big.length}`);
  } finally { g.restore(); }
});
