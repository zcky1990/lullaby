import { equal, ok } from "node:assert/strict";
import {
  attachTerminalController,
  closeAllTerminalSessions,
  createTerminalSession,
  getTerminalSession,
  latestTerminalSession,
  listAppTerminalSessions,
  listTerminalSessions,
  MAX_SESSIONS_PER_WORKSPACE,
  normalizeTerminalText,
  pushTerminalOutput,
  readTerminalOutput,
  removeTerminalSession,
  resizeTerminal,
  serializeTerminalSession,
  setTerminalStatus,
  stripAnsi,
  subscribeTerminalOutput,
  sweepTerminalSessions,
  terminalPreview,
  TerminalRingBuffer,
  waitForTerminalIdle,
  writeTerminalInput,
} from "../src/server/terminal-sessions.ts";

const WS = "/tmp/workspace-a";
const encoder = new TextEncoder();

function freshSession(workspace = WS) {
  return createTerminalSession({
    workspace,
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
}

Deno.test("ring buffer: offset absolut, tail default, dan truncation", () => {
  const buffer = new TerminalRingBuffer(20);
  buffer.append("abcdefghij");
  equal(buffer.total, 10);
  equal(buffer.start, 0);

  buffer.append("klmnopqrst");
  equal(buffer.total, 20);
  equal(buffer.start, 0);

  buffer.append("uvwxyz");
  // 6 karakter awal dibuang, offset tetap maju
  equal(buffer.total, 26);
  equal(buffer.start, 6);
  equal(buffer.read({ ansi: true }).output, "ghijklmnopqrstuvwxyz");

  const tail = buffer.read({ since: 0, ansi: true });
  equal(tail.truncated, true, "since yang sudah dibuang harus ditandai truncated");
  equal(tail.offset, 26);
});

Deno.test("ring buffer: tailLines mengambil baris terakhir saja", () => {
  const buffer = new TerminalRingBuffer();
  buffer.append("satu\ndua\ntiga\nempat\n");
  const result = buffer.read({ tailLines: 2, ansi: true });
  equal(result.output, "empat\n");
});

Deno.test("ring buffer: reset offset setelah clear", () => {
  const buffer = new TerminalRingBuffer();
  buffer.append("halo");
  buffer.clear();
  equal(buffer.size, 0);
  equal(buffer.total, 4);
  equal(buffer.read({ since: 0 }).output, "");
});

Deno.test("normalize terminal text: ANSI dibuang, progres \\r diringkas", () => {
  equal(stripAnsi("\u001b[31merror\u001b[0m"), "error");
  equal(normalizeTerminalText("\u001b[1m10%\u001b[0m"), "10%");
  // progres memakai \r: yang terlihat hanya segmen terakhir
  equal(normalizeTerminalText("10%\r55%\r100%\nselesai"), "100%\nselesai");
  // OSC title sequence ikut dibuang
  equal(normalizeTerminalText("\u001b]0;judul\u0007halo"), "halo");
});

Deno.test("registry: input sebelum PTY siap diantrekan, bukan hilang", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  equal(session.status, "starting");

  equal(writeTerminalInput(session, "a"), false);
  equal(writeTerminalInput(session, "b"), false);

  const written: string[] = [];
  const resized: Array<{ cols: number; rows: number }> = [];
  resizeTerminal(session, 120, 40);
  attachTerminalController(session, {
    write: (data) => written.push(data),
    resize: (cols, rows) => resized.push({ cols, rows }),
    close: () => undefined,
  });

  equal(written.join(""), "ab", "input yang mengantre harus dikirim setelah attach");
  equal(resized.length, 1);
  equal(resized[0].cols, 120);

  setTerminalStatus(session, "ready");
  equal(writeTerminalInput(session, "c"), true);
  equal(written.join(""), "abc");
  closeAllTerminalSessions();
});

Deno.test("registry: output UTF-8 yang terpotong antar chunk tetap utuh", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  const bytes = encoder.encode("héllo ✓");
  pushTerminalOutput(session, bytes.slice(0, 2));
  pushTerminalOutput(session, bytes.slice(2));
  equal(readTerminalOutput(session, { ansi: true }).output, "héllo ✓");
  equal(session.status, "ready", "output pertama menandai sesi siap");
  closeAllTerminalSessions();
});

Deno.test("registry: subscriber menerima frame mentah dan bisa unsubscribe", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  const received: Uint8Array[] = [];
  const unsubscribe = subscribeTerminalOutput(session, (chunk) => received.push(chunk));
  pushTerminalOutput(session, encoder.encode("satu"));
  unsubscribe();
  pushTerminalOutput(session, encoder.encode("dua"));
  equal(received.length, 1);
  equal(new TextDecoder().decode(received[0]), "satu");
  closeAllTerminalSessions();
});

Deno.test("registry: remove menutup controller dan menandai sesi closed", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  let closed = false;
  attachTerminalController(session, {
    write: () => undefined,
    resize: () => undefined,
    close: () => {
      closed = true;
    },
  });
  equal(removeTerminalSession(session.id), true);
  equal(closed, true);
  equal(session.closed, true);
  equal(getTerminalSession(session.id), undefined);
  equal(removeTerminalSession(session.id), false);
});

Deno.test("registry: sesi dibatasi per workspace (yang mati dibuang lebih dulu)", () => {
  closeAllTerminalSessions();
  const first = freshSession();
  setTerminalStatus(first, "exited", { exitCode: 0 });
  for (let i = 0; i < MAX_SESSIONS_PER_WORKSPACE - 1; i++) freshSession();
  equal(listTerminalSessions(WS).length, MAX_SESSIONS_PER_WORKSPACE);

  freshSession();
  equal(getTerminalSession(first.id), undefined, "sesi exited jadi korban pertama");
  equal(listTerminalSessions(WS).length, MAX_SESSIONS_PER_WORKSPACE);
  closeAllTerminalSessions();
});

Deno.test("registry: sesi di-scope per workspace", () => {
  closeAllTerminalSessions();
  const a = freshSession("/tmp/a");
  const b = freshSession("/tmp/b");
  equal(listTerminalSessions("/tmp/a").length, 1);
  const latestB = latestTerminalSession("/tmp/b");
  equal(latestB?.id, b.id);
  equal(serializeTerminalSession(a).workspace, "/tmp/a");
  closeAllTerminalSessions();
});

Deno.test("registry: sesi aplikasi tidak tercampur dengan sesi workspace", () => {
  closeAllTerminalSessions();
  const project = freshSession();
  const app = createTerminalSession({
    workspace: WS,
    scope: "app",
    shell: "/bin/zsh",
    shellKind: "zsh",
    cols: 80,
    rows: 24,
  });
  equal(project.scope, "project", "default scope tetap project");
  equal(app.scope, "app");

  equal(listTerminalSessions(WS).length, 1, "daftar project hanya berisi sesi project");
  equal(latestTerminalSession(WS)?.id, project.id);

  const appSessions = listAppTerminalSessions();
  equal(appSessions.length, 1);
  equal(appSessions[0].id, app.id);
  equal(serializeTerminalSession(app).scope, "app");
  closeAllTerminalSessions();
});

Deno.test("registry: preview membuang ANSI dan hanya beberapa baris", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  pushTerminalOutput(session, encoder.encode("lama\n\u001b[32mbaru\u001b[0m\n"));
  equal(terminalPreview(session, 1), "baru");
  closeAllTerminalSessions();
});

Deno.test("registry: sweep membuang sesi tanpa penonton yang sudah lama", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  const future = Date.now() + 3 * 60 * 60 * 1000;
  equal(sweepTerminalSessions(future).includes(session.id), true);
  equal(getTerminalSession(session.id), undefined);
  closeAllTerminalSessions();
});

Deno.test("registry: sweep tidak menyentuh sesi yang masih ditonton", () => {
  closeAllTerminalSessions();
  const session = freshSession();
  const unsubscribe = subscribeTerminalOutput(session, () => undefined);
  const future = Date.now() + 3 * 60 * 60 * 1000;
  equal(sweepTerminalSessions(future).length, 0);
  unsubscribe();
  closeAllTerminalSessions();
});

Deno.test("waitForTerminalIdle: selesai setelah output berhenti", async () => {
  closeAllTerminalSessions();
  const session = freshSession();
  setTerminalStatus(session, "ready");
  pushTerminalOutput(session, encoder.encode("mulai\n"));
  const started = Date.now();
  const idle = await waitForTerminalIdle(session, { idleMs: 60, timeoutMs: 1_000, pollMs: 20 });
  equal(idle, true);
  ok(Date.now() - started >= 60, "harus menunggu minimal idleMs");
  closeAllTerminalSessions();
});
