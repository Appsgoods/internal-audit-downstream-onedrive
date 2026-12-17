import { sign } from "hono/jwt";

// Bab 11: JWT expired 8 jam
const EXP_SECONDS = 8 * 60 * 60;

export async function createToken(userId: string, secret: string, sessionVersion: number): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign({ id: userId, sv: sessionVersion, iat: now, exp: now + EXP_SECONDS }, secret, "HS256");
}

