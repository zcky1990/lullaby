/**
 * Terminal milik aplikasi — sesi terminal yang tidak terikat project.
 *
 * Sesi project memakai `projects.workspace_path` sebagai cwd dan scope; sesi
 * aplikasi memakai direktori home pengguna (`appTerminalCwd()`), jadi terminal
 * tetap bisa dibuka walau belum ada project terpilih.
 *
 * Semua endpoint (termasuk WebSocket) dimatikan kecuali sakelar
 * `app_terminal_enabled` aktif (`GET/PUT /api/settings/app-terminal`, UI Global
 * Settings → Terminal). Default mati. Menyetel sakelar ke `false` sekaligus
 * menutup sesi aplikasi yang masih hidup supaya tidak ada PTY yatim (endpoint
 * sesi sudah 403, jadi sesi itu tidak bisa di-kill lagi dari UI).
 *
 * Pola modul mandiri (sama seperti `routes/terminal.ts`): mengembalikan `null`
 * bila path bukan milik modul ini, lalu dirangkai di `main.ts` — jadi
 * `router.ts` tidak perlu disentuh.
 *
 * Endpoint:
 * - `GET/PUT /api/settings/app-terminal`  sakelar `{ enabled }` (+ `cwd`)
 * - `GET      /api/app-terminals`         daftar sesi aplikasi + cuplikan output
 * - `GET      /api/app-terminals/:id`     detail + output (since/tailLines/ansi)
 * - `DELETE   /api/app-terminals/:id`     matikan sesi (kill PTY)
 * - WS       `/api/app-terminal?cols=&rows=&shell=&session=&replay=`  sesi baru/reattach
 */
import { AppTerminalSettingsInput } from "../../config/schema_app_terminal.ts";
import { appTerminalCwd } from "../../core/paths.ts";
import { readAppTerminalEnabled, writeAppTerminalEnabled } from "../app-terminal-settings.ts";
import { isAuthorized, json, readJson, record } from "../http.ts";
import { handleTerminal, readTerminalShellSetting } from "../terminal.ts";
import {
  getTerminalSession,
  listAppTerminalSessions,
  readTerminalOutput,
  removeTerminalSession,
  serializeTerminalSession,
  type TerminalSession,
} from "../terminal-sessions.ts";

const SETTINGS_PATH = "/api/settings/app-terminal";
const WS_PATH = "/api/app-terminal";
const LIST_PATTERN = /^\/api\/app-terminals$/;
const SESSION_PATTERN = /^\/api\/app-terminals\/([^/]+)$/;

const MAX_TAIL_LINES = 1_000;
const DEFAULT_TAIL_LINES = 200;
const MAX_OUTPUT_CHARS = 200_000;

/** Decode aman: segmen rusak (`%zz`) dibiarkan apa adanya. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function numberParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

async function handleSettingsGet(): Promise<Response> {
  return json({ enabled: await readAppTerminalEnabled(), cwd: appTerminalCwd() });
}

async function handleSettingsSave(req: Request): Promise<Response> {
  const parsed = AppTerminalSettingsInput.safeParse(await readJson(req));
  if (!parsed.success) {
    return json({ error: "invalid_input", issues: parsed.error.issues }, 400);
  }
  await writeAppTerminalEnabled(parsed.data.enabled);
  if (!parsed.data.enabled) {
    // PTY tidak boleh yatim: setelah sakelar mati endpoint sesi ikut 403.
    for (const session of listAppTerminalSessions()) removeTerminalSession(session.id);
  }
  await record("settings.app_terminal_updated", { enabled: parsed.data.enabled });
  return json({ enabled: parsed.data.enabled, cwd: appTerminalCwd() });
}

async function handleList(req: Request): Promise<Response> {
  if (req.method.toUpperCase() !== "GET") return json({ error: "method_not_allowed" }, 405);
  const sessions = listAppTerminalSessions().map(serializeTerminalSession);
  return json({ cwd: appTerminalCwd(), enabled: await readAppTerminalEnabled(), sessions });
}

function appSession(sessionId: string): TerminalSession | undefined {
  const session = getTerminalSession(sessionId);
  if (!session || session.scope !== "app") return undefined;
  return session;
}

async function handleSession(sessionId: string, req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "DELETE") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const session = appSession(sessionId);
  if (!session) return json({ error: "session_not_found" }, 404);

  if (method === "DELETE") {
    removeTerminalSession(session.id);
    await record("terminal.app_session_killed", { sessionId: session.id });
    return json({ ok: true, id: session.id });
  }

  const url = new URL(req.url);
  const tailLines = numberParam(url, "tailLines");
  const output = readTerminalOutput(session, {
    since: numberParam(url, "since"),
    tailLines: Math.min(Math.max(tailLines ?? DEFAULT_TAIL_LINES, 1), MAX_TAIL_LINES),
    ansi: url.searchParams.get("ansi") === "1",
    maxChars: MAX_OUTPUT_CHARS,
  });
  return json({ session: serializeTerminalSession(session), ...output });
}

/**
 * Handler modul terminal aplikasi. Mengembalikan `null` bila path bukan milik
 * modul ini sehingga rantai handler di `main.ts` bisa lanjut.
 */
export async function handleAppTerminalRequest(req: Request): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const isSettings = pathname === SETTINGS_PATH;
  const isWs = pathname === WS_PATH;
  const isList = LIST_PATTERN.test(pathname);
  const sessionMatch = SESSION_PATTERN.exec(pathname);
  if (!isSettings && !isWs && !isList && !sessionMatch) return null;

  if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);

  try {
    if (isSettings) {
      const method = req.method.toUpperCase();
      if (method === "GET") return await handleSettingsGet();
      if (method === "PUT") return await handleSettingsSave(req);
      return json({ error: "method_not_allowed" }, 405);
    }

    if (!(await readAppTerminalEnabled())) {
      return json({ error: "app_terminal_disabled" }, 403);
    }

    if (isWs) {
      const defaultShell = await readTerminalShellSetting();
      return handleTerminal(req, appTerminalCwd(), defaultShell, "app");
    }
    if (!sessionMatch) return await handleList(req);
    return await handleSession(safeDecode(sessionMatch[1]), req);
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
}
