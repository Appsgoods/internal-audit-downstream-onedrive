"""QA mockup IA-DS: uji alur penuh terhadap Worker lokal (wrangler dev + D1 lokal).

Prasyarat:
  1. backend/.dev.vars berisi JWT_SECRET (>=32 karakter),
     BOOTSTRAP_ADMIN_EMAIL=admin@mock.local, BOOTSTRAP_ADMIN_PASSWORD=AdminMock12345
  2. Migrasi lokal diterapkan ke direktori persist kosong, contoh:
       cd backend && npx wrangler d1 migrations apply internal-audit-downstream --local --persist-to /tmp/ia-ds-qa
  3. Server jalan: npx wrangler dev --local --port 8787 --persist-to /tmp/ia-ds-qa
  4. Jalankan: python3 scripts/qa-mockup.py
Skrip membuat pengguna mock sendiri (Admin bootstrap, Auditor, PIC) dan
tidak menyentuh data produksi.
"""

import json, urllib.request, urllib.error, sys, csv, io, base64, uuid

BASE = "http://localhost:8787"
fails = []
def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f" :: {extra}"))
    if not cond: fails.append(name)

def call(method, path, token=None, body=None, raw=None, headers=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    r = urllib.request.Request(BASE + path, data=data, method=method)
    if token: r.add_header("Authorization", f"Bearer {token}")
    if body is not None: r.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items(): r.add_header(k, v)
    try:
        with urllib.request.urlopen(r, timeout=25) as resp:
            txt = resp.read().decode(errors="replace")
            try: return resp.status, json.loads(txt or "{}")
            except Exception: return resp.status, {"_text": txt[:200]}
    except urllib.error.HTTPError as e:
        raw2 = e.read().decode(errors="replace")
        try: return e.code, json.loads(raw2 or "{}")
        except Exception: return e.code, {"raw": raw2[:200]}

def multipart(fields, file_field, filename, content, ctype):
    boundary = "----qa" + uuid.uuid4().hex
    buf = io.BytesIO()
    for k, v in fields.items():
        buf.write(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())
    buf.write(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{file_field}\"; filename=\"{filename}\"\r\nContent-Type: {ctype}\r\n\r\n".encode())
    buf.write(content); buf.write(f"\r\n--{boundary}--\r\n".encode())
    return buf.getvalue(), {"Content-Type": f"multipart/form-data; boundary={boundary}"}

def login(email, pw):
    s, r = call("POST", "/api/auth/login", body={"email": email, "password": pw})
    return s, r

# --- sesi & pengguna ---
s, r = login("admin@mock.local", "AdminMock12345"); admin = r.get("token")
check("login Admin bootstrap", s == 200 and bool(admin), f"{s} {r}")
s, r = call("POST", "/api/admin/users", admin, {"nama": "Auditor Mock", "email": "auditor@mock.local", "password": "AuditorMock12345", "role": "Auditor", "departemen": "IA"})
check("buat Auditor", s < 300, f"{s} {r}")
s, r = call("POST", "/api/admin/users", admin, {"nama": "PIC Mock", "email": "pic@mock.local", "password": "PicMock12345", "role": "PIC", "departemen": "QA"})
check("buat PIC", s < 300, f"{s} {r}")
s, ra = login("auditor@mock.local", "AuditorMock12345"); auditor = ra.get("token")
s, rp = login("pic@mock.local", "PicMock12345"); pic = rp.get("token"); pic_id = (rp.get("user") or {}).get("id")
check("login Auditor & PIC", bool(auditor) and bool(pic), f"{ra} {rp}")
s, r = call("GET", "/api/auth/me", pic)
check("me PIC", s == 200 and (r.get("data") or {}).get("role") == "PIC", f"{s} {r}")

# --- buat temuan ---
s, r = call("POST", "/api/findings", admin, {
    "judul": "Temuan QA original", "deskripsi": "Deskripsi QA", "action_plan": "Perbaiki QA",
    "pic_id": pic_id, "target_tanggal": "2026-12-31", "no_laporan": "LAP-QA-1",
    "periode": "Desember 2026", "nama_pt": "PT Mock", "prioritas": "Tinggi",
    "tipe_risiko": "Risiko Operasional", "nilai_temuan": 2500000})
fid = ((r.get("data") or {}).get("id") or r.get("id"))
check("buat temuan", s < 300 and bool(fid), f"{s} {r}")
s, r = call("GET", f"/api/findings/{fid}", pic)
detail = r.get("data") or {}; plans = detail.get("action_plans") or []
plan_id = plans[0]["id"] if plans else None
check("PIC membuka detail & plan", s == 200 and bool(plan_id), f"{s} {r}")
check("detail punya verified_by_nama (null)", "verified_by_nama" in detail and "closed_by_nama" in detail)

# dashboard PIC: worklist berisi temuan ini
s, r = call("GET", "/api/dashboard", pic)
wl = r.get("worklist") or []
check("dashboard PIC worklist memuat temuan", s == 200 and any(w.get("finding_id") == fid for w in wl), f"{s} {r}")
check("dashboard PIC progress_percent sudah dihapus", s == 200 and "progress_percent" not in r, f"keys={list(r)[:10]}")
check("dashboard due_soon berupa list", isinstance(r.get("due_soon"), list), f"{r.get('due_soon')}")
check("dashboard plans_waiting angka", isinstance(r.get("plans_waiting"), (int, float)), f"{r.get('plans_waiting')}")
s, r = call("GET", "/api/dashboard", auditor)
check("dashboard Auditor", s == 200 and r.get("role") == "Auditor" and "monthly_cutoff" in r, f"{s}")

# --- edit -> versi + diff ---
s, r = call("PATCH", f"/api/findings/{fid}", admin, {"judul": "Temuan QA hasil edit"})
check("edit judul", s < 300, f"{s} {r}")
s, r = call("GET", f"/api/findings/{fid}/versions", auditor)
vs = r.get("data") or []
check("versi ada (Auditor boleh lihat)", s == 200 and len(vs) >= 1, f"{s} {r}")
vid = vs[0]["id"] if vs else None
s, r = call("GET", f"/api/findings/{fid}/versions/{vid}", auditor)
chg = [c for c in ((r.get("data") or {}).get("changes") or []) if c.get("field") == "judul"]
check("diff judul benar", bool(chg) and chg[0]["current"] == "Temuan QA hasil edit" and chg[0]["version"] == "Temuan QA original", f"{s} {r}")
s, r = call("GET", f"/api/findings/{fid}/versions/{vid}", pic)
check("PIC ditolak diff (403)", s == 403, f"{s}")

# --- workflow PIC: Jalan -> bukti -> Selesai ---
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", pic, {"status": "Jalan"})
check("PIC Mulai (Jalan)", s < 300, f"{s} {r}")
png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=")
body, hdrs = multipart({"finding_id": fid, "action_plan_id": plan_id}, "file", "bukti.png", png, "image/png")
s, r = call("POST", "/api/evidence/upload", pic, raw=body, headers=hdrs)
check(" PIC unggah bukti PNG", s < 300, f"{s} {r}")
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", pic, {"status": "Selesai"})
check("PIC Kirim Verifikasi (Selesai)", s < 300, f"{s} {r}")
# Temuan berencana Selesai naik ke teratas daftar Auditor (sinkron badge/notifikasi)
s, r = call("POST", "/api/findings", admin, {
    "judul": "Temuan QA kedua lebih baru", "deskripsi": "QA2", "action_plan": "Plan kedua",
    "pic_id": pic_id, "target_tanggal": "2026-12-31", "no_laporan": "LAP-QA-WAIT-2",
    "periode": "Desember 2026", "nama_pt": "PT Mock", "prioritas": "Sedang",
    "tipe_risiko": "Operasional", "nilai_temuan": 0})
fid2 = ((r.get("data") or {}).get("id") or r.get("id"))
s, r = call("GET", "/api/findings?page=1", auditor)
lst = r.get("data") or []
idx_main = next((i for i, f in enumerate(lst) if f.get("id") == fid), -1)
idx_second = next((i for i, f in enumerate(lst) if f.get("id") == fid2), -1)
row_main = next((f for f in lst if f.get("id") == fid), {})
check("temuan menunggu verifikasi paling atas di daftar Auditor", s == 200 and 0 <= idx_main < idx_second, f"s={s} idx_main={idx_main} idx_second={idx_second}")
check("plan_waiting terisi pada temuan yang menunggu", row_main.get("plan_waiting") == 1, f"{row_main.get('plan_waiting')}")


# Auditor mendapat notifikasi SUBMISSION saat PIC menekan Selesai
s, r = call("GET", "/api/notifications", auditor)
check("Auditor menerima notifikasi SUBMISSION", s == 200 and any(n.get("type") == "SUBMISSION" and n.get("finding_id") == fid for n in (r.get("data") or [])), f"{s} {r}")
# Auditor mengunggah bukti tambahan -> PIC menerima EVIDENCE_UPLOADED
body, hdrs = multipart({"finding_id": fid, "action_plan_id": plan_id}, "file", "bukti-auditor.png", png, "image/png")
s, r = call("POST", "/api/evidence/upload", auditor, raw=body, headers=hdrs)
check("Auditor unggah bukti tambahan", s < 300, f"{s} {r}")
s, r = call("GET", "/api/notifications", pic)
check("PIC menerima EVIDENCE_UPLOADED", s == 200 and any(n.get("type") == "EVIDENCE_UPLOADED" for n in (r.get("data") or [])), f"{s} {r}")

# komentar diskusi
s, r = call("POST", f"/api/comments/{fid}", pic, {"content": "Komentar QA dari PIC"})
cid = ((r.get("data") or {}).get("id") or r.get("id"))
check("PIC komentar", s < 300 and bool(cid), f"{s} {r}")
s, r = call("PATCH", f"/api/comments/{fid}/{cid}", pic, {"content": "Komentar QA suntingan"})
check("PIC edit komentar", s < 300, f"{s} {r}")
s, r = call("GET", f"/api/comments/{fid}", auditor)
check("Auditor membaca komentar", s == 200 and any(c.get("content") == "Komentar QA suntingan" for c in (r.get("data") or [])), f"{s} {r}")

# --- Auditor verifikasi plan + tutup temuan ---
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", auditor, {"status": "Terverifikasi"})
check("Auditor verifikasi plan", s < 300, f"{s} {r}")
s, r = call("POST", f"/api/findings/{fid}/workflow", auditor, {"action": "verify", "note": "Baik"})
check("Auditor Verifikasi & Tutup", s < 300, f"{s} {r}")
s, r = call("GET", f"/api/findings/{fid}", auditor)
d = r.get("data") or {}
check("status Closed + nama verifier/penutup = Auditor Mock",
      d.get("status") == "Closed" and d.get("verified_by_nama") == "Auditor Mock" and d.get("closed_by_nama") == "Auditor Mock",
      f"{s} status={d.get('status')} vb={d.get('verified_by_nama')} cb={d.get('closed_by_nama')}")

# --- PIC: temuan Closed hilang dari daftar default, muncul lagi saat revisi per plan ---
s, r = call("GET", "/api/findings", pic)
check("PIC daftar default TIDAK memuat temuan Closed", s == 200 and all(f.get("id") != fid for f in (r.get("data") or [])), f"{s}")
s, r = call("GET", "/api/findings?status=Closed", pic)
check("PIC filter eksplisit status=Closed tetap menemukan", s == 200 and any(f.get("id") == fid for f in (r.get("data") or [])), f"{s}")
s, r = call("POST", f"/api/findings/{fid}/workflow", auditor, {"action": "request_revision", "note": "x"})
check("workflow request_revision level temuan sudah dihapus (400)", s == 400, f"{s} {r}")
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", auditor, {"status": "Perlu Perbaikan", "verification_note": "Perbaiki lagi QA"})
check("Auditor Minta Revisi plan Terverifikasi pada temuan Closed", s < 300, f"{s} {r}")
s, r = call("GET", f"/api/findings/{fid}", auditor)
d = r.get("data") or {}; pl = (d.get("action_plans") or [])[0] if d.get("action_plans") else {}
check("plan hasil revisi = Perlu Perbaikan, temuan ikut terbuka", pl.get("status") == "Perlu Perbaikan" and d.get("status") == "Perlu Perbaikan", f"{s} plan={pl.get('status')} finding={d.get('status')}")
check("cap verifikasi/penutupan lama dibersihkan", d.get("verified_by_nama") is None and d.get("closed_by_nama") is None, f"vb={d.get('verified_by_nama')} cb={d.get('closed_by_nama')}")
s, r = call("GET", "/api/findings", pic)
check("temuan muncul lagi di daftar PIC setelah revisi plan", s == 200 and any(f.get("id") == fid for f in (r.get("data") or [])), f"{s}")
# tutup kembali: PIC minta verifikasi ulang -> Auditor verifikasi plan -> workflow verify
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", pic, {"status": "Selesai"})
check("PIC Minta Verifikasi ulang setelah revisi", s < 300, f"{s} {r}")
s, r = call("PATCH", f"/api/findings/{fid}/action-plans/{plan_id}", auditor, {"status": "Terverifikasi"})
s2, r2 = call("POST", f"/api/findings/{fid}/workflow", auditor, {"action": "verify", "note": "Ditutup lagi"})
check("tutup kembali setelah revisi", s < 300 and s2 < 300, f"{s} {r} / {s2} {r2}")

# --- edit profil sendiri (PIC ubah nama + departemen) ---
s, r = call("PATCH", "/api/auth/me", pic, {"nama": "PIC Mock Diperbarui", "departemen": "QA Mock"})
d = r.get("data") or {}
check("PIC edit profil nama+departemen", s < 300 and d.get("nama") == "PIC Mock Diperbarui" and d.get("departemen") == "QA Mock", f"{s} {r}")
s, r = call("GET", "/api/auth/me", pic)
check("/me PIC mencerminkan profil baru", (r.get("data") or {}).get("nama") == "PIC Mock Diperbarui", f"{s} {r}")

# --- presence: PIC online setelah heartbeat, Auditor offline ---
s, r = call("POST", "/api/auth/presence", pic, {})
check("PIC heartbeat presence", s < 300, f"{s} {r}")
s, r = call("GET", "/api/auth/presence", admin)
pres = r.get("data") or []
me_pic = [x for x in pres if x.get("id") == pic_id]
check("presence oleh Admin: PIC online=true", s == 200 and me_pic and me_pic[0].get("online") is True, f"{s} {r}")
check("presence memuat departemen PIC", bool(me_pic) and me_pic[0].get("departemen") == "QA Mock", f"{pres}")

# --- notifikasi PIC ---
s, r = call("GET", "/api/notifications/unread-count", pic)
check("unread-count PIC > 0", s == 200 and (r.get("unread") or 0) > 0, f"{s} {r}")
s, r = call("GET", "/api/notifications", pic)
notes = r.get("data") or []
check("daftar notifikasi PIC ada", s == 200 and len(notes) >= 1, f"{s} {r}")
if notes:
    s2, _ = call("PATCH", f"/api/notifications/{notes[0]['id']}/read", pic)
    check("tandai satu notifikasi terbaca", s2 < 300, f"{s2}")

# --- display settings: Admin PUT -> PIC GET ikut berubah ---
ALL_TRUE = {"banner": True, "kpi": True, "worklist": True, "cutoff": True, "analysis": True}
s, r = call("PUT", "/api/settings/display", admin, {"dashboard_sections": {**ALL_TRUE, "kpi": False}})
check("Admin PUT display kpi=false", s < 300, f"{s} {r}")
s, r = call("GET", "/api/settings/display", pic)
check("PIC GET display kpi=false", s == 200 and ((r.get("data") or {}).get("dashboard_sections") or {}).get("kpi") is False, f"{s} {r}")
s, r = call("PUT", "/api/settings/display", admin, {"dashboard_sections": ALL_TRUE})
check("Admin kembalikan display", s < 300, f"{s} {r}")

# --- saved views ---
s, r = call("POST", "/api/saved-views", pic, {"name": "Tugas overdue saya", "params": {"due": "overdue", "status": "open"}})
sv = r.get("data") or {}
check("PIC simpan saved view", s == 201 and bool(sv.get("id")), f"{s} {r}")
s, r = call("GET", "/api/saved-views", pic)
check("PIC list saved view", s == 200 and any(v["id"] == sv.get("id") for v in (r.get("data") or [])), f"{s}")
s, r = call("GET", "/api/saved-views", auditor)
check("saved view Auditor terpisah", s == 200 and (r.get("data") or []) == [], f"{s}")

# --- filter daftar temuan ---
s, r = call("GET", "/api/findings?status=Closed", auditor)
check("filter status Closed menemukan temuan", s == 200 and any(f.get("id") == fid for f in (r.get("data") or [])), f"{s}")

# --- audit logs ---
s, r = call("GET", "/api/audit-logs?page=1&page_size=25", auditor)
acts = [x.get("action") for x in (r.get("data") or [])]
check("audit log Auditor terbaca", s == 200 and len(acts) > 0, f"{s} {acts[:5]}")

# --- master PT ---
s, r = call("POST", "/api/master/pt", auditor, {"nama": "PT QA Baru"})
check("buat PT master", s < 300, f"{s} {r}")

# --- import CSV ---
HEADERS = ["No","Team Leader","Pembuat Issue","Tanggal","Bulan","Tahun","No.Laporan Audit","Urutan","Nama PT/Entity","Quartal","No. dan Judul Temuan Audit","Penyebab","Dampak Resiko","Urutan 2","Resiko Temuan (H/M/L)","Nilai Temuan (Rp)","Rekomendasi Audit dan Tindakan Perbaikan (Kesepakatan dengan Auditee saat Closing Audit)","Due Date","IA Follow Up (on Progress/Done)","Departemen yang Bertanggung Jawab","PIC Yang Bertanggung Jawab","Respond Update dari Manajemen dan Estimasi Penyelesaian","Today","Melebihi Due Date(hari)","Tanggal Done","Tipe Risiko","Kategori Risiko"]
buf = io.StringIO(); w = csv.writer(buf)
w.writerow(["Template Import Temuan Audit — IA-DS"]); w.writerow(["petunjuk"]); w.writerow(["petunjuk 2"])
w.writerow(HEADERS)
row = [""] * len(HEADERS)
idx = {h: i for i, h in enumerate(HEADERS)}
row[idx["No"]] = 1; row[idx["Tanggal"]] = "2026-12-01"; row[idx["No.Laporan Audit"]] = "QA-IMPORT-001"
row[idx["Urutan"]] = 1; row[idx["Nama PT/Entity"]] = "PT Mock"
row[idx["No. dan Judul Temuan Audit"]] = "Temuan hasil import QA"
row[idx["Penyebab"]] = "Sebab QA"; row[idx["Dampak Resiko"]] = "Dampak QA"
row[idx["Resiko Temuan (H/M/L)"]] = "High"; row[idx["Nilai Temuan (Rp)"]] = "5000"
row[idx["Rekomendasi Audit dan Tindakan Perbaikan (Kesepakatan dengan Auditee saat Closing Audit)"]] = "Perbaiki QA import"
row[idx["Due Date"]] = "2026-12-20"; row[idx["IA Follow Up (on Progress/Done)"]] = "Progress"
row[idx["Departemen yang Bertanggung Jawab"]] = "QA"; row[idx["PIC Yang Bertanggung Jawab"]] = "PIC Mock"
row[idx["Tipe Risiko"]] = "Risiko Operasional"
w.writerow(row)
body, hdrs = multipart({}, "file", "mock-import.csv", buf.getvalue().encode(), "text/csv")
s, r = call("POST", "/api/findings/import", auditor, raw=body, headers=hdrs)
check("import CSV 1 baris", s < 300 and (r.get("created") or 0) >= 1, f"{s} {r}")
s, r = call("GET", "/api/findings?q=import%20QA", auditor)
check("temuan import muncul di pencarian", s == 200 and any("import QA" in (f.get("judul") or "") for f in (r.get("data") or [])), f"{s}")

# Registrasi PIC baru -> Admin menerima REGISTRATION; id asing -> 404; tutup manual -> PIC menerima FINDING_CLOSED
s, r = call("POST", "/api/auth/register", body={"nama": "PIC Antri", "email": "pic-antri@mock.local", "password": "PicAntri12345"})
check("registrasi PIC pending", s < 300, f"{s} {r}")
s, r = call("GET", "/api/notifications", admin)
check("Admin menerima REGISTRATION", s == 200 and any(n.get("type") == "REGISTRATION" for n in (r.get("data") or [])), f"{s} {r}")
s, r = call("PATCH", "/api/notifications/00000000-0000-4000-8000-000000000000/read", pic)
check("tandai-baca id asing -> 404", s == 404, f"{s} {r}")
s, r = call("POST", "/api/findings", admin, {
    "judul": "Temuan QA tutup manual", "deskripsi": "QA", "action_plan": "Tutup manual QA",
    "pic_id": pic_id, "target_tanggal": "2026-12-31", "no_laporan": "LAP-QA-2",
    "periode": "Desember 2026", "nama_pt": "PT Mock", "prioritas": "Sedang",
    "tipe_risiko": "Operasional", "nilai_temuan": 0})
fid2 = ((r.get("data") or {}).get("id") or r.get("id"))
s2, r2 = call("POST", f"/api/findings/{fid2}/workflow", admin, {"action": "close", "note": "QA tutup manual"})
check("Admin tutup manual temuan kedua", s < 300 and s2 < 300 and bool(fid2), f"{s} {r} / {s2} {r2}")
s, r = call("GET", "/api/notifications", pic)
check("PIC menerima FINDING_CLOSED dari tutup manual", s == 200 and any(n.get("type") == "FINDING_CLOSED" and n.get("finding_id") == fid2 for n in (r.get("data") or [])), f"{s} {r}")
s, r = call("PATCH", "/api/notifications/read-all", pic)
s2, r2 = call("GET", "/api/notifications/unread-count", pic)
check("read-all mengosongkan unread PIC", s < 300 and s2 == 200 and r2.get("unread") == 0, f"{s} {r} / {s2} {r2}")

# --- backup admin ---
s, r = call("GET", "/api/admin/backup", admin)
check("backup JSON Admin 200", s == 200 and isinstance(r, dict) and len(r) > 0, f"{s}")

print()
if fails:
    print("QA GAGAL:", ", ".join(fails)); sys.exit(1)
print("QA MOCKUP: SEMUA PASS")
