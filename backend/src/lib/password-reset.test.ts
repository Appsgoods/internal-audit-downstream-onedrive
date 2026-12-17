import assert from "node:assert/strict";
import test from "node:test";
import { RESET_TOKEN_TTL_MS, generateResetToken, hashResetToken, resetTokenExpiry } from "./password-reset.ts";

test("generateResetToken menghasilkan 64 karakter heksadesimal dan selalu unik", () => {
  const a = generateResetToken();
  const b = generateResetToken();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.match(b, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
});

test("hashResetToken deterministik, berbentuk hash SHA-256, dan berbeda dari token asli", async () => {
  const token = generateResetToken();
  const h1 = await hashResetToken(token);
  const h2 = await hashResetToken(token);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.notEqual(h1, token);
});

test("resetTokenExpiry berada RESET_TOKEN_TTL_MS setelah waktu acuan", () => {
  const from = new Date("2026-12-16T00:00:00.000Z");
  assert.equal(resetTokenExpiry(from), new Date(from.getTime() + RESET_TOKEN_TTL_MS).toISOString());
});
