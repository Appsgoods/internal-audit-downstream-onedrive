import { Hono } from "hono";
import type { Env } from "../middleware/auth";

const app = new Hono<Env>();

app.get("/", async (c) => {
  const user = c.get("user");
  if (user.role === "PIC") return c.json({ message: "Akses ditolak" }, 403);

  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(c.req.query("page_size") || "25", 10) || 25));
  const q = (c.req.query("q") || "").trim();
  const action = (c.req.query("action") || "").trim();

  const where: string[] = [];
  const binds: unknown[] = [];
  if (q) {
    where.push("(al.details LIKE ? OR al.user_nama LIKE ? OR al.action LIKE ? OR f.no_laporan LIKE ? OR f.judul LIKE ?)");
    const like = `%${q}%`;
    binds.push(like, like, like, like, like);
  }
  if (action) {
    where.push("al.action = ?");
    binds.push(action);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const countStmt = c.env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_logs al LEFT JOIN findings f ON f.id = al.finding_id ${whereSql}`);
  const countRow = await (binds.length ? countStmt.bind(...binds) : countStmt).first<{ n: number }>();
  const total = countRow?.n ?? 0;

  const rows = await c.env.DB.prepare(
    `SELECT al.*, f.no_laporan AS finding_no_laporan, f.judul AS finding_judul
     FROM audit_logs al
     LEFT JOIN findings f ON f.id = al.finding_id
     ${whereSql}
     ORDER BY al.created_at DESC LIMIT ? OFFSET ?`
  ).bind(...binds, pageSize, (page - 1) * pageSize).all();

  const actionRows = await c.env.DB.prepare(
    "SELECT DISTINCT action FROM audit_logs ORDER BY action ASC"
  ).all<{ action: string }>();

  return c.json({
    data: rows.results ?? [],
    total,
    page,
    page_size: pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    actions: (actionRows.results ?? []).map((r) => r.action),
  });
});

export default app;
