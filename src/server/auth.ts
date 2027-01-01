// Wallet sign-in: the user signs one message, then holds an HMAC-signed session cookie.
import { createHmac, timingSafeEqual } from "node:crypto";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { normalizeSuiAddress, isValidSuiAddress } from "@mysten/sui/utils";
import { verifyPersonalMessageSignature } from "@mysten/sui/verify";
import { loginMessage } from "@/lib/loginMessage";
import { graphqlUrl } from "./chain";
import { HttpError, requiredEnv } from "./http";

export const SESSION_COOKIE = "vv_session";
const SESSION_SECONDS = 24 * 60 * 60;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;

const sign = (payload: string) => {
  const secret = requiredEnv("SESSION_SECRET");
  if (secret.length < 32) throw new HttpError(503, "SESSION_SECRET must be at least 32 characters");
  return createHmac("sha256", secret).update(payload).digest("base64url");
};

export async function createSession(
  req: Request,
  input: { address: string; issuedAt: string; signature: string },
) {
  if (!isValidSuiAddress(input.address)) throw new HttpError(400, "Invalid address");
  const address = normalizeSuiAddress(input.address);
  const age = Date.now() - Date.parse(input.issuedAt);
  if (!(age > -60_000 && age < LOGIN_WINDOW_MS)) throw new HttpError(401, "Sign-in request expired. Check your clock.");

  // Binding the message to this host stops a signature collected by another site being reused here.
  const host = req.headers.get("host") ?? "";
  const message = new TextEncoder().encode(loginMessage(host, address, input.issuedAt));
  try {
    // zkLogin signatures can only be checked by the chain; all others verify locally.
    const zkLogin = parseSerializedSignature(input.signature).signatureScheme === "ZkLogin";
    await verifyPersonalMessageSignature(message, input.signature, zkLogin
      ? { address, client: new SuiGraphQLClient({ url: graphqlUrl(), network: "testnet" }) }
      : { address, offline: true });
  } catch {
    throw new HttpError(401, "Signature verification failed");
  }

  const payload = Buffer.from(JSON.stringify({ a: address, e: Date.now() + SESSION_SECONDS * 1000 })).toString("base64url");
  const secure = process.env.NODE_ENV === "production" && !host.startsWith("localhost") ? "; Secure" : "";
  return {
    address,
    cookie: `${SESSION_COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
  };
}

export function readSession(req: Request): string | null {
  const raw = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
  const [payload, mac] = raw?.split(".") ?? [];
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(mac);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const { a, e } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { a: string; e: number };
  return Date.now() < e ? a : null;
}

export function requireUser(req: Request): string {
  const address = readSession(req);
  if (!address) throw new HttpError(401, "Sign in with your wallet first");
  return address;
}
