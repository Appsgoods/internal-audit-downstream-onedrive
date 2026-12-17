import { Hono } from "hono";
import type { Env } from "../middleware/auth";
import { allow } from "../middleware/auth";
import { writeLog } from "../lib/audit";

const app = new Hono<Env>();
app.use("*", allow("Admin", "Auditor"));

app.get("/pt", async (c) => {
  const rows = await c.env.DB.prepare("SELECT * FROM master_pt ORDER BY nama ASC").all();
  return c.json({ data: rows.results });
});

app.post("/pt", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<any>().catch(() => ({}));
  const nama = String(body.nama || "").trim();
  if (!nama) return c.json({ message: "Nama PT wajib diisi" }, 400);
  
  const id = crypto.randomUUID();
  try {
    await c.env.DB.prepare("INSERT INTO master_pt (id, nama, created_at) VALUES (?, ?, ?)")
      .bind(id, nama, new Date().toISOString()).run();
    await writeLog(c.env.DB, user, "MASTER_PT_ADD", `Menambah PT: ${nama}`);
    return c.json({ id }, 201);
  } catch (e) {
    return c.json({ message: "PT sudah ada atau gagal disimpan" }, 400);
  }
});

export default app;