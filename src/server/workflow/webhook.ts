/**
 * NEXT-11: guard untuk webhook masuk (`POST /api/hooks/workflows/:id/:slug`).
 *
 * Modul ini murni (tanpa SQLite / fs) supaya mudah dites:
 * - `generateWebhookSecret()` — token acak `lw_…` per workflow.
 * - `webhookSignature()` + `authenticateWebhookRequest()` — auth token
 *   (`X-Lullaby-Token` / `Authorization: Bearer`) dan HMAC-SHA256 opsional
 *   (`X-Lullaby-Signature: sha256=<hex>` atas `${timestamp}.${nonce}.${body}`).
 * - `consumeWebhookNonce()` — anti-replay (nonce sekali pakai, TTL 10 menit).
 * - `checkWebhookRateLimit()` — sliding window per workflow (default 60/menit).
 *
 * Guard CSRF/CORS (`SEC-1`): route webhook **tidak** memakai cookie sesi, tidak
 * mengirim header CORS, dan menolak request yang membawa `Origin` (browser
 * cross-site selalu mengirimnya) — lihat `src/server/routes/workflow-hooks.ts`.
 */
import { isAllowedParamOverrideKey } from "./params.ts";
import type { WorkflowDefinition } from "./types.ts";

export const WEBHOOK_TOKEN_HEADER = "x-lullaby-token";
export const WEBHOOK_SIGNATURE_HEADER = "x-lullaby-signature";
export const WEBHOOK_TIMESTAMP_HEADER = "x-lullaby-timestamp";
export const WEBHOOK_NONCE_HEADER = "x-lullaby-nonce";

/**
 * Payload JSON → params run. Hanya param yang dideklarasikan workflow yang
 * diteruskan (`isAllowedParamOverrideKey`), plus alias `PAYLOAD` bila workflow
 * mendeklarasikannya (berisi body mentah).
 */
export function webhookPayloadParams(
  definition: WorkflowDefinition,
  payload: Record<string, unknown>,
  rawBody: string,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!isAllowedParamOverrideKey(definition.params, key)) continue;
    if (value === null || value === undefined) continue;
    params[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  const hasPayloadParam = definition.params.some((param) => param.name === "PAYLOAD");
  if (hasPayloadParam && !params.PAYLOAD) {
    params.PAYLOAD = rawBody.trim() || "{}";
  }
  return params;
}

/** Selisih jam maksimum untuk request bertanda tangan (ms). */
export const WEBHOOK_TIMESTAMP_TOLERANCE_MS = 5 * 60_000;
export const WEBHOOK_NONCE_TTL_MS = 10 * 60_000;
export const WEBHOOK_RATE_WINDOW_MS = 60_000;
export const WEBHOOK_RATE_MAX = 60;
export const WEBHOOK_MAX_BODY_BYTES = 1_000_000;

const SECRET_PREFIX = "lw_";
const SECRET_BYTES = 24;

export function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const token = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${SECRET_PREFIX}${token}`;
}

/** Perbandingan constant-time (SEC-L4). */
export function safeEqualSecret(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.byteLength !== right.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < left.byteLength; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

export interface WebhookCredentials {
  token: string | null;
  signature: string | null;
  timestamp: string | null;
  nonce: string | null;
}

export function readWebhookCredentials(headers: Headers): WebhookCredentials {
  const token = headers.get(WEBHOOK_TOKEN_HEADER)?.trim() ||
    bearerToken(headers.get("authorization")) ||
    null;
  return {
    token,
    signature: headers.get(WEBHOOK_SIGNATURE_HEADER)?.trim() || null,
    timestamp: headers.get(WEBHOOK_TIMESTAMP_HEADER)?.trim() || null,
    nonce: headers.get(WEBHOOK_NONCE_HEADER)?.trim() || null,
  };
}

function bearerToken(raw: string | null): string | null {
  if (!raw) return null;
  const match = /^bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : null;
}

export function normalizeSignature(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith("sha256=") ? trimmed.slice("sha256=".length) : trimmed;
}

/** HMAC-SHA256 hex atas `${timestamp}.${nonce}.${body}`. */
export async function webhookSignature(
  secret: string,
  timestamp: string,
  nonce: string,
  body: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const payload = new TextEncoder().encode(`${timestamp}.${nonce}.${body}`);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, payload));
  return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toMillis(raw: string): number | null {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? value * 1000 : value;
}

export type WebhookAuthMode = "token" | "token+signature";

export type WebhookAuthError =
  | "missing_token"
  | "invalid_token"
  | "missing_signature_headers"
  | "stale_timestamp"
  | "invalid_signature"
  | "replayed";

export interface WebhookAuthOk {
  ok: true;
  mode: WebhookAuthMode;
}

export interface WebhookAuthFail {
  ok: false;
  error: WebhookAuthError;
}

export type WebhookAuthResult = WebhookAuthOk | WebhookAuthFail;

export interface WebhookAuthInput {
  secret: string;
  body: string;
  credentials: WebhookCredentials;
  /** Namespace nonce cache — biasanya `${projectId}:${slug}`. */
  namespace: string;
  now?: number;
}

/**
 * Token wajib cocok. `X-Lullaby-Signature` opsional: bila dikirim, HMAC harus
 * valid, `X-Lullaby-Timestamp` harus segar, dan `X-Lullaby-Nonce` belum pernah
 * dipakai (anti-replay).
 */
export async function authenticateWebhookRequest(
  input: WebhookAuthInput,
): Promise<WebhookAuthResult> {
  const { credentials, secret } = input;
  if (!credentials.token) return { ok: false, error: "missing_token" };
  if (!safeEqualSecret(credentials.token, secret)) {
    return { ok: false, error: "invalid_token" };
  }
  if (!credentials.signature) return { ok: true, mode: "token" };

  const timestamp = credentials.timestamp;
  const nonce = credentials.nonce;
  if (!timestamp || !nonce) return { ok: false, error: "missing_signature_headers" };

  const now = input.now ?? Date.now();
  const millis = toMillis(timestamp);
  if (millis === null || Math.abs(now - millis) > WEBHOOK_TIMESTAMP_TOLERANCE_MS) {
    return { ok: false, error: "stale_timestamp" };
  }

  const expected = await webhookSignature(secret, timestamp, nonce, input.body);
  if (!safeEqualSecret(normalizeSignature(credentials.signature), expected)) {
    return { ok: false, error: "invalid_signature" };
  }
  if (!consumeWebhookNonce(input.namespace, nonce, now)) {
    return { ok: false, error: "replayed" };
  }
  return { ok: true, mode: "token+signature" };
}

const nonces = new Map<string, number>();

function pruneNonces(now: number): void {
  for (const [key, expiresAt] of nonces) {
    if (expiresAt <= now) nonces.delete(key);
  }
}

/** `true` = nonce baru (diterima); `false` = replay (tolak). */
export function consumeWebhookNonce(
  namespace: string,
  nonce: string,
  now: number = Date.now(),
): boolean {
  pruneNonces(now);
  const key = `${namespace}:${nonce}`;
  if (nonces.has(key)) return false;
  nonces.set(key, now + WEBHOOK_NONCE_TTL_MS);
  return true;
}

export function resetWebhookNonces(): void {
  nonces.clear();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

export interface WebhookRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function checkWebhookRateLimit(
  key: string,
  now: number = Date.now(),
  max: number = WEBHOOK_RATE_MAX,
  windowMs: number = WEBHOOK_RATE_WINDOW_MS,
): WebhookRateLimitResult {
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: max - 1, retryAfterSec: 0 };
  }
  existing.count += 1;
  if (existing.count > max) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, remaining: max - existing.count, retryAfterSec: 0 };
}

export function resetWebhookRateLimits(): void {
  buckets.clear();
}
