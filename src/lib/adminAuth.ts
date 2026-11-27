import crypto from "crypto";
import { NextRequest } from "next/server";

export const AUTH_SECRET =
  process.env.ADMIN_AUTH_SECRET || "ksn-super-store-secure-admin-secret-key-2026";
export const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || "2218";
export const ADMIN_COOKIE_NAME = "ksn_admin_session";

/**
 * Creates an HMAC-signed session token valid for 7 days.
 */
export function createSignedSessionToken(): string {
  const payload = JSON.stringify({
    role: "admin",
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  const encodedPayload = Buffer.from(payload).toString("base64url");
  const signature = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies an HMAC-signed admin session token and checks expiration.
 */
export function verifySignedSessionToken(token: string): boolean {
  if (!token || !token.includes(".")) return false;
  const [encodedPayload, signature] = token.split(".");
  if (!encodedPayload || !signature) return false;

  const expectedSignature = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(encodedPayload)
    .digest("base64url");

  if (signature !== expectedSignature) return false;

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString());
    if (payload.exp && Date.now() > payload.exp) {
      return false;
    }
    return payload.role === "admin";
  } catch {
    return false;
  }
}

/**
 * Checks whether the incoming Next.js request carries a valid admin session cookie.
 */
export function isAdminRequestAuthorized(req: NextRequest): boolean {
  const cookie = req.cookies.get(ADMIN_COOKIE_NAME);
  if (!cookie?.value) return false;
  return verifySignedSessionToken(cookie.value);
}
