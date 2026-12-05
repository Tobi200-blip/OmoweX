import { createHash, createHmac, randomBytes } from "node:crypto";

/** A PIN is exactly 6 digits. */
export const PIN_RE = /^\d{6}$/;

/** PINs that are too easy to guess. */
export function weakPin(pin: string): boolean {
  if (/^(\d)\1{5}$/.test(pin)) return true; // 111111
  if ("0123456789012345".includes(pin) || "9876543210987654".includes(pin)) return true; // 123456, 654321
  return false;
}

/**
 * What we actually store as the login password. A 6-digit PIN is shorter than the password rules allow,
 * so we mix it with a server-side secret first. A stolen database alone can't be used to guess PINs offline.
 */
export function pinToPassword(pin: string): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`omowex-pin:${pin}`).digest("hex");
}

/** A fresh invite token (shown once, in the link) and the hash we keep. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
