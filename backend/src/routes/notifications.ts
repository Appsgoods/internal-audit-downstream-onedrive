import { Hono } from "hono";
import type { Env } from "../middleware/auth";

const app = new Hono<Env>();

// Polling ringan untuk badge lonceng: satu COUNT terindeks, tanpa memuat isi notifikasi.
// Dipakai frontend tiap menit agar kuota request/rows-read paket gratis tidak terkuras.
app.get("/unread-count", async (c) => {
  const user = c.get("user");
  const unread = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0"
  ).bind(user.id).first<{ n: number }>();
  return c.json({ unread: unread?.n ?? 0 });
});

app.get("/", async (c) => {
  const user = c.get("user");
  const rows = await c.env.DB.prepare(
    `SELECT id, finding_id, action_plan_id, type, title, message, is_read, created_at
     FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
  ).bind(user.id).all();
  const unread = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0"
  ).bind(user.id).first<{ n: number }>();
  return c.json({ data: rows.results ?? [], unread: unread?.n ?? 0 });
});

app.patch("/read-all", async (c) => {
  const user = c.get("user");
  await c.env.DB.prepare(
    "UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0"
  ).bind(user.id).run();
  return c.json({ message: "Semua notifikasi ditandai terbaca" });
});

app.patch("/:id/read", async (c) => {
  const user = c.get("user");
  const result = await c.env.DB.prepare(
    "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?"
  ).bind(c.req.param("id"), user.id).run();
  if ((result.meta?.changes ?? 0) < 1) {
    return c.json({ message: "Notifikasi tidak ditemukan" }, 404);
  }
  return c.json({ message: "Notifikasi ditandai terbaca" });
});

export default app;
