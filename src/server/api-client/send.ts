/**
 * Eksekutor HTTP + guard SSRF untuk Menu API (LOCAL-7AD9D7).
 *
 * Server lokal ini bisa menembak URL apa pun — termasuk API internal aplikasi
 * sendiri (yang membawa cookie `app_token`) atau metadata cloud
 * (`169.254.169.254`). Karena itu:
 *
 * 1. skema URL hanya `http | https`,
 * 2. default **blokir** loopback / private / link-local / `.local`,
 * 3. alamat aplikasi sendiri **selalu** diblok, walau `allowLocalhost = true`,
 * 4. cookie & authorization milik aplikasi tidak pernah diteruskan (header
 *    hanya berasal dari definisi request user),
 * 5. body response dipotong 2 MB (`truncated: true`), redirect maks 5 dan
 *    setiap hop divalidasi ulang,
 * 6. timeout default 15 s (1–60 s) → `504 timeout`,
 * 7. response **tidak disimpan** ke DB/riwayat (transien).
 */
import type { ApiAuthInput, ApiSendInput } from "../../config/schema-api.ts";
import { request as httpRequest } from "../../integrations/http.ts";
import { ApiClientError } from "./types.ts";

export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

let appAddress: { hostname: string; port: number } | null = null;

/** Didaftarkan `main.ts` setelah `Deno.serve` supaya guard tahu port aplikasi. */
export function setAppAddress(address: { hostname: string; port: number }): void {
  appAddress = { hostname: address.hostname, port: address.port };
}

export function appAddressForTest(
  address: { hostname: string; port: number } | null,
): void {
  appAddress = address;
}

export type HostClass = "app" | "loopback" | "private" | "link_local" | "local_suffix" | "public";

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function inCidr(value: number, base: string, bits: number): boolean {
  const baseValue = ipv4ToInt(base);
  if (baseValue === null) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((value & mask) >>> 0) === ((baseValue & mask) >>> 0);
}

/** Klasifikasi host murni (tanpa network) — dipakai test dan guard. */
export function classifyHost(hostname: string, port?: number): HostClass {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return "loopback";

  if (appAddress) {
    const appHost = appAddress.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const sameHost = host === appHost ||
      (isLoopbackName(host) && isLoopbackName(appHost));
    if (sameHost && (port === undefined || port === appAddress.port)) return "app";
  }

  if (isLoopbackName(host)) return "loopback";

  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (mapped) return classifyHost(mapped[1], port);

  if (host.includes(":")) {
    if (host === "::1" || host === "0:0:0:0:0:0:0:1") return "loopback";
    if (/^fe[89ab][0-9a-f]:/.test(host)) return "link_local";
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return "private";
    return "public";
  }

  if (host.endsWith(".local") || host === "local") return "local_suffix";

  const value = ipv4ToInt(host);
  if (value !== null) {
    if (inCidr(value, "127.0.0.0", 8)) return "loopback";
    if (inCidr(value, "0.0.0.0", 8)) return "loopback";
    if (inCidr(value, "169.254.0.0", 16)) return "link_local";
    if (inCidr(value, "10.0.0.0", 8)) return "private";
    if (inCidr(value, "172.16.0.0", 12)) return "private";
    if (inCidr(value, "192.168.0.0", 16)) return "private";
    if (inCidr(value, "100.64.0.0", 10)) return "private";
    return "public";
  }

  return "public";
}

function isLoopbackName(host: string): boolean {
  return host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    /^127\./.test(host);
}

export interface UrlGuardOptions {
  allowLocalhost: boolean;
}

/**
 * Guard **pure**: parse + klasifikasi, tanpa network.
 * Melempar `ApiClientError` 400 `url_not_allowed` dengan alasan yang bisa
 * ditampilkan UI.
 */
export function assertUrlAllowed(rawUrl: string, options: UrlGuardOptions): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ApiClientError(400, "url_not_allowed", `URL tidak valid: ${rawUrl}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiClientError(
      400,
      "url_not_allowed",
      `Skema URL tidak diizinkan: ${url.protocol.replace(":", "")} (hanya http/https).`,
    );
  }
  if (url.username || url.password) {
    throw new ApiClientError(
      400,
      "url_not_allowed",
      "Kredensial di URL tidak didukung. Pakai tab Auth.",
    );
  }

  const port = url.port ? Number(url.port) : undefined;
  const hostClass = classifyHost(url.hostname, port);
  if (hostClass === "app") {
    throw new ApiClientError(
      400,
      "url_not_allowed",
      "URL menunjuk ke API aplikasi ini sendiri (diblok untuk mencegah SSRF/cookie app_token).",
    );
  }
  if (hostClass === "public") return url;
  if (options.allowLocalhost) return url;

  const reasons: Record<Exclude<HostClass, "public" | "app">, string> = {
    loopback: "loopback (127.0.0.1/::1/localhost)",
    private: "IP private (10/8, 172.16/12, 192.168/16)",
    link_local: "link-local / metadata cloud (169.254/16)",
    local_suffix: "domain .local",
  };
  throw new ApiClientError(
    400,
    "url_not_allowed",
    `Target ${hostClass.replace("_", "-")} diblok: ${
      reasons[hostClass as keyof typeof reasons]
    }. Aktifkan "izinkan localhost" pada collection bila memang perlu.`,
    { hostClass },
  );
}

export function resolveTemplate(value: string, variables: Record<string, string>): string {
  return value.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, name: string) => {
    const found = variables[name];
    return found === undefined ? match : found;
  });
}

function applyAuth(
  url: URL,
  headers: Record<string, string>,
  auth: ApiAuthInput | undefined,
): void {
  if (!auth || auth.type === "none") return;
  if (auth.type === "bearer" && auth.token) {
    headers.authorization = `Bearer ${auth.token}`;
    return;
  }
  if (auth.type === "basic") {
    const raw = `${auth.username ?? ""}:${auth.password ?? ""}`;
    const encoded = btoa(
      String.fromCharCode(...new TextEncoder().encode(raw)),
    );
    headers.authorization = `Basic ${encoded}`;
    return;
  }
  if (auth.type === "apiKey" && auth.key) {
    if (auth.in === "query") url.searchParams.set(auth.key, auth.value ?? "");
    else headers[auth.key.toLowerCase()] = auth.value ?? "";
  }
}

function bodyPayload(input: ApiSendInput): string | undefined {
  if (input.body.mode === "none" || !input.body.raw) return undefined;
  return input.body.raw;
}

function contentTypeFor(mode: string): string | null {
  if (mode === "json") return "application/json";
  if (mode === "urlencoded") return "application/x-www-form-urlencoded";
  return null;
}

export interface ApiSendResult {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
  durationMs: number;
  size: number;
  url: string;
  redirects: number;
}

async function readCapped(response: Response): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) {
    const text = await response.text();
    const truncated = text.length > MAX_RESPONSE_BYTES;
    return { text: truncated ? text.slice(0, MAX_RESPONSE_BYTES) : text, truncated };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const remaining = MAX_RESPONSE_BYTES - total;
    if (value.byteLength >= remaining) {
      chunks.push(value.subarray(0, remaining));
      total += remaining;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(merged), truncated };
}

export interface SendContext {
  allowLocalhost: boolean;
  variables: Record<string, string>;
}

/** Eksekusi request user; hasil transien (tidak dipersist). */
export async function sendApiRequest(
  input: ApiSendInput,
  context: SendContext,
): Promise<ApiSendResult> {
  const variables = context.variables;
  const rawUrl = resolveTemplate(input.url, variables);
  const url = assertUrlAllowed(rawUrl, { allowLocalhost: context.allowLocalhost });

  for (const item of input.query) {
    if (!item.enabled || !item.key) continue;
    url.searchParams.append(
      resolveTemplate(item.key, variables),
      resolveTemplate(item.value, variables),
    );
  }

  const headers: Record<string, string> = {};
  for (const header of input.headers) {
    if (!header.enabled || !header.key) continue;
    const name = resolveTemplate(header.key, variables).toLowerCase();
    if (HOP_BY_HOP.has(name) || name === "cookie") continue;
    headers[name] = resolveTemplate(header.value, variables);
  }

  const auth: ApiAuthInput | undefined = input.auth
    ? {
      ...input.auth,
      token: input.auth.token ? resolveTemplate(input.auth.token, variables) : undefined,
      username: input.auth.username ? resolveTemplate(input.auth.username, variables) : undefined,
      password: input.auth.password ? resolveTemplate(input.auth.password, variables) : undefined,
      value: input.auth.value ? resolveTemplate(input.auth.value, variables) : undefined,
    }
    : undefined;
  applyAuth(url, headers, auth);

  const rawBody = bodyPayload(input);
  const body = rawBody === undefined ? undefined : resolveTemplate(rawBody, variables);
  const contentType = contentTypeFor(input.body.mode);
  if (contentType && body !== undefined && !headers["content-type"]) {
    headers["content-type"] = contentType;
  }

  const method = input.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD" && body !== undefined;
  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1000),
    60_000,
  );

  const started = performance.now();
  let redirects = 0;
  let current = url;

  while (true) {
    let result: { status: number; text: string; headers: Headers };
    try {
      result = await httpRequest(
        current.toString(),
        {
          method,
          headers,
          body: hasBody ? body : undefined,
          redirect: "manual",
        },
        timeoutMs,
      );
    } catch (error) {
      const message = (error as Error).message;
      if (/abort/i.test(message)) {
        throw new ApiClientError(
          504,
          "timeout",
          `Request melewati batas waktu ${timeoutMs} ms.`,
        );
      }
      throw new ApiClientError(502, "send_failed", `Gagal menghubungi target: ${message}`);
    }

    const location = result.headers.get("location");
    if (result.status >= 300 && result.status < 400 && location) {
      if (redirects >= MAX_REDIRECTS) {
        throw new ApiClientError(
          502,
          "send_failed",
          `Redirect melebihi batas ${MAX_REDIRECTS} hop.`,
        );
      }
      const next = new URL(location, current);
      current = assertUrlAllowed(next.toString(), { allowLocalhost: context.allowLocalhost });
      redirects += 1;
      continue;
    }

    const durationMs = Math.round(performance.now() - started);
    const responseHeaders: Record<string, string> = {};
    for (const [key, value] of result.headers) {
      if (HOP_BY_HOP.has(key.toLowerCase())) continue;
      responseHeaders[key] = value;
    }
    const text = result.text;
    const truncated = text.length > MAX_RESPONSE_BYTES;
    return {
      ok: result.status >= 200 && result.status < 400,
      status: result.status,
      statusText: "",
      headers: responseHeaders,
      body: truncated ? text.slice(0, MAX_RESPONSE_BYTES) : text,
      truncated,
      durationMs,
      size: new TextEncoder().encode(text).byteLength,
      url: current.toString(),
      redirects,
    };
  }
}

export { readCapped };
