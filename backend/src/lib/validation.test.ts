import test from "node:test";
import assert from "node:assert/strict";
import { getSafeUploadExtension, sanitizeFileName, validateUpload, validateUploadFileName } from "./validation.ts";

test("validateUpload rejects unsupported mime and oversize", () => {
  assert.match(validateUpload("text/plain", 10) || "", /Hanya file/);
  assert.match(validateUpload("application/pdf", 10 * 1024 * 1024 + 1) || "", /10MB/);
  assert.equal(validateUpload("application/pdf", 1024), null);
});

test("video and audio recordings are allowed with a larger media limit", () => {
  assert.equal(validateUpload("video/mp4", 50 * 1024 * 1024), null);
  assert.match(validateUpload("video/mp4", 100 * 1024 * 1024 + 1) || "", /100MB/);
  assert.equal(validateUpload("audio/mpeg", 20 * 1024 * 1024), null);
  assert.equal(validateUpload("audio/x-wav", 1024), null);
  assert.equal(validateUpload("audio/ogg", 1024), null);
  assert.equal(validateUpload("audio/mp4", 1024), null);
  assert.match(validateUpload("video/x-msvideo", 1024) || "", /Hanya file/);
});

test("media file names must match video/audio extensions", () => {
  assert.equal(validateUploadFileName("rekaman.mp4", "video/mp4"), null);
  assert.equal(validateUploadFileName("suara.MP3", "audio/mpeg"), null);
  assert.equal(validateUploadFileName("klip.wav", "audio/x-wav"), null);
  assert.match(validateUploadFileName("video.pdf", "video/mp4") || "", /tidak sesuai|Ekstensi/);
  assert.equal(getSafeUploadExtension("video/mp4", "video.M4V"), "m4v");
  assert.equal(getSafeUploadExtension("audio/ogg", "suara.opus"), "opus");
});

test("validateUploadFileName blocks mismatch and traversal", () => {
  assert.match(validateUploadFileName("../evil.pdf", "application/pdf") || "", /tidak valid/);
  assert.match(validateUploadFileName("note.pdf.exe", "application/pdf") || "", /tidak sesuai|Ekstensi/);
  assert.equal(validateUploadFileName("evidence.PDF", "application/pdf"), null);
});

test("sanitize and extension mapping are safe", () => {
  assert.equal(getSafeUploadExtension("application/pdf", "x.txt"), "pdf");
  assert.equal(sanitizeFileName('bad"name\n.pdf'), "bad_name_.pdf");
});
