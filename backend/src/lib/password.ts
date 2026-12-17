import bcrypt from "bcryptjs";

const PBKDF2_PREFIX = "pbkdf2_sha256";
// Batas maksimum iterasi PBKDF2 di Cloudflare Workers (workerd) adalah 100.000.
const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(
  plain: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(plain),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    KEY_BYTES * 8
  );
  return new Uint8Array(bits);
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const derived = await derivePbkdf2(plain, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(derived)}`;
}

export function needsRehash(storedHash: string): boolean {
  return !storedHash.startsWith(`${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$`);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (hash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = hash.split("$");
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) {
      return false;
    }
    try {
      const salt = fromBase64(parts[2]);
      const expected = fromBase64(parts[3]);
      if (expected.length !== KEY_BYTES) return false;
      const derived = await derivePbkdf2(plain, salt, iterations);
      return constantTimeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  if (/^\$2[aby]\$\d{2}\$/.test(hash)) {
    return bcrypt.compare(plain, hash);
  }

  return false;
}
