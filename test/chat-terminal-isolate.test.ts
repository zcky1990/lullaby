import { equal, ok } from "node:assert/strict";

/**
 * LOCAL-9E4116: eksekusi perintah yang diminta AI di isolate terminal milik
 * sesi chat (gate izin → eksekusi → output masuk kembali ke turn yang sama).
 *
 * Test ini memakai SQLite sementara (`RND_APP_DATA_DIR`) dan menjalankan
 * perintah shell sungguhan di isolate — tanpa membuka sesi terminal pengguna.
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);

const db = await import("../src/db/db.ts");
const terminalDb = await import("../src/db/chat-terminal.ts");
const isolateMod = await import("../src/server/chat/terminal-isolate.ts");
const accessGate = await import("../src/server/chat/terminal-access.ts");
const terminalSessions = await import("../src/server/terminal-sessions.ts");
const { CHAT_TOOL_CATALOG, executeTool, toolsFor } = await import("../src/server/chat/tools.ts");
const { NON_IDEMPOTENT_TOOLS } = await import("../src/server/chat/journal.ts");
type Run = import("../src/server/chat/types.ts").Run;

const workspace = await Deno.makeTempDir();
const project = await db.createProject({
  id: crypto.randomUUID(),
  name: "Chat Terminal Isolate",
  workspacePath: workspace,
});

async function newSession(title = "Sesi isolate"): Promise<string> {
  const session = await db.createChatSession(project.id, title);
  return session.id;
}

function fakeRun(
  sessionId: string,
  requestTerminalAccess?: ((label: string) => Promise<"allow" | "deny">) | null,
): Run {
  return {
    id: crypto.randomUUID(),
    workspace,
    projectId: project.id,
    sessionId,
    mode: "build",
    skills: new Map(),
    mcpTools: new Map(),
    createdTickets: [],
    changes: [],
    pendingBatch: [],
    pendingChanges: new Map(),
    batchResults: new Map(),
    turns: [],
    createdAt: 0,
    requestTerminalAccess: requestTerminalAccess ?? null,
  } as unknown as Run;
}

let callCounter = 0;

async function runCommand(
  run: Run,
  command: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  return await executeTool(run, {
    id: `call-${++callCounter}`,
    name: "run_terminal_command",
    arguments: JSON.stringify({ command, ...extra }),
  });
}

interface CommandPayload {
  command: string;
  isolate: string;
  session: string;
  access: string | null;
  status: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  truncated: boolean;
  stdout: string;
  stderr: string;
  output: string;
  error?: string;
  recordId: string;
  hint: string;
}

/* -------------------------------------------------------------------------- *
 * Registry tool
 * -------------------------------------------------------------------------- */

Deno.test("run_terminal_command: terdaftar di katalog, Build-only, non-idempoten", () => {
  const entry = CHAT_TOOL_CATALOG.find((item) => item.name === "run_terminal_command");
  ok(entry, "tool harus ada di katalog");
  equal(entry.requiresApproval, false, "gate izin diurus per sesi, bukan prompt per call");
  equal(NON_IDEMPOTENT_TOOLS.has("run_terminal_command"), true);

  const build = toolsFor(workspace, "build", false).map((tool) => tool.name);
  ok(build.includes("run_terminal_command"));
  const plan = toolsFor(workspace, "plan", false).map((tool) => tool.name);
  equal(plan.includes("run_terminal_command"), false);
  const withoutWorkspace = toolsFor(null, "build", false).map((tool) => tool.name);
  equal(withoutWorkspace.includes("run_terminal_command"), false);
});

/* -------------------------------------------------------------------------- *
 * Gate izin (murni)
 * -------------------------------------------------------------------------- */

Deno.test("gate: tersimpan allow → boleh tanpa prompt", async () => {
  let prompted = false;
  const result = await accessGate.ensureTerminalAccess({
    sessionId: "s1",
    read: () => Promise.resolve("allow"),
    write: () => {
      throw new Error("tidak boleh menulis saat keputusan sudah ada");
    },
    prompt: () => {
      prompted = true;
      return Promise.resolve("allow");
    },
  });
  equal(result.allowed, true);
  equal(result.source, "stored-allow");
  equal(prompted, false);
});

Deno.test("gate: tersimpan not-allow → ditolak tanpa prompt", async () => {
  let prompted = false;
  const result = await accessGate.ensureTerminalAccess({
    sessionId: "s1",
    read: () => Promise.resolve("not-allow"),
    write: () => Promise.resolve(),
    prompt: () => {
      prompted = true;
      return Promise.resolve("allow");
    },
  });
  equal(result.allowed, false);
  equal(result.source, "stored-deny");
  equal(result.decision, "not-allow");
  equal(prompted, false);
  ok(result.message.includes("not-allow"));
});

Deno.test("gate: belum ada keputusan → prompt; allow/deny langsung disimpan", async () => {
  let stored: "allow" | "not-allow" | null = null;
  const writes: string[] = [];
  const allow = await accessGate.ensureTerminalAccess({
    sessionId: "s2",
    read: () => Promise.resolve(stored),
    write: (_id, decision) => {
      writes.push(decision);
      stored = decision;
      return Promise.resolve();
    },
    prompt: () => Promise.resolve("allow"),
  });
  equal(allow.allowed, true);
  equal(allow.prompted, true);
  equal(allow.source, "prompt-allow");
  equal(writes[0], "allow");

  stored = null;
  const deny = await accessGate.ensureTerminalAccess({
    sessionId: "s2",
    read: () => Promise.resolve(stored),
    write: (_id, decision) => {
      writes.push(decision);
      stored = decision;
      return Promise.resolve();
    },
    prompt: () => Promise.resolve("deny"),
  });
  equal(deny.allowed, false);
  equal(deny.source, "prompt-deny");
  equal(writes[1], "not-allow");
});

Deno.test("gate: tanpa kanal prompt → ditolak dengan alasan, tidak menyimpan apa pun", async () => {
  let wrote = false;
  const result = await accessGate.ensureTerminalAccess({
    sessionId: "s3",
    read: () => Promise.resolve(null),
    write: () => {
      wrote = true;
      return Promise.resolve();
    },
    prompt: null,
  });
  equal(result.allowed, false);
  equal(result.source, "no-channel");
  equal(result.decision, null);
  equal(wrote, false);
  ok(result.message.includes("tidak ada UI"));
});

/* -------------------------------------------------------------------------- *
 * End-to-end: prompt → izin → eksekusi otomatis (tanpa sesi terminal pengguna)
 * -------------------------------------------------------------------------- */

Deno.test("e2e: perintah dijalankan otomatis di isolate setelah izin diberikan", async () => {
  terminalSessions.closeAllTerminalSessions();
  isolateMod.terminateAllChatIsolates();

  const sessionId = await newSession("Sesi e2e");
  await terminalDb.setChatTerminalAccess(sessionId, "allow", { actor: "user" });

  const run = fakeRun(sessionId);
  const raw = await runCommand(run, "printf 'halo-dari-isolate'");
  const payload = JSON.parse(raw) as CommandPayload;

  equal(payload.status, "done");
  equal(payload.exitCode, 0);
  equal(payload.access, "allow");
  ok(payload.stdout.includes("halo-dari-isolate"));
  ok(payload.durationMs >= 0);
  ok(payload.isolate.startsWith("isolate-"));
  equal(payload.session, sessionId);
  ok(payload.hint.includes("sukses"));

  // Tidak ada sesi terminal pengguna yang dibuat/dipakai.
  equal(terminalSessions.terminalSessionCount(), 0);
  equal(terminalSessions.listTerminalSessions(workspace).length, 0);

  // Isolate terdaftar untuk sesi ini saja.
  const isolate = isolateMod.getChatIsolate(sessionId);
  ok(isolate);
  equal(isolate.status, "ready");
  equal(isolateMod.chatIsolateCount(), 1);

  // Output + exit code + timing tercatat di DB untuk inspeksi.
  const commands = await terminalDb.listChatTerminalCommands(sessionId);
  equal(commands.length, 1);
  const record = commands[0];
  equal(record.id, payload.recordId);
  equal(record.status, "done");
  equal(record.exit_code, 0);
  ok(record.stdout.includes("halo-dari-isolate"));
  ok(record.duration_ms >= 0);
  ok(record.finished_at);
});

Deno.test("e2e: AI bisa melanjutkan turn yang sama (chain perintah + tulis file)", async () => {
  const sessionId = await newSession("Sesi chain");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");
  const run = fakeRun(sessionId);

  const first = JSON.parse(
    await runCommand(run, "printf 'satu\\n' > chain.txt && cat chain.txt"),
  ) as CommandPayload;
  equal(first.status, "done");
  ok(first.stdout.includes("satu"));

  const second = JSON.parse(
    await runCommand(run, "test -f chain.txt && wc -c < chain.txt | tr -d ' '"),
  ) as CommandPayload;
  equal(second.status, "done");
  equal(second.exitCode, 0);
  equal(second.stdout.trim(), "5");
  equal(second.isolate, first.isolate, "isolate yang sama dipakai ulang untuk sesi ini");

  const records = await terminalDb.listChatTerminalCommands(sessionId);
  equal(records.length, 2);
});

Deno.test("e2e: exit code non-zero + stdout/stderr dipisah dan tercatat", async () => {
  const sessionId = await newSession("Sesi gagal");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");
  const run = fakeRun(sessionId);

  const payload = JSON.parse(
    await runCommand(run, "echo keluar; echo salah >&2; exit 3"),
  ) as CommandPayload;

  equal(payload.status, "failed");
  equal(payload.exitCode, 3);
  ok(payload.stdout.includes("keluar"));
  ok(payload.stderr.includes("salah"));
  ok(payload.hint.includes("Exit code"));

  const [record] = await terminalDb.listChatTerminalCommands(sessionId);
  equal(record.status, "failed");
  equal(record.exit_code, 3);
  ok(record.stderr.includes("salah"));
});

/* -------------------------------------------------------------------------- *
 * Gate dalam alur chat (prompt, penolakan, revoke)
 * -------------------------------------------------------------------------- */

Deno.test("e2e: belum ada keputusan → prompt muncul sekali lalu diizinkan", async () => {
  const sessionId = await newSession("Sesi prompt");
  const labels: string[] = [];
  const run = fakeRun(sessionId, (label) => {
    labels.push(label);
    return Promise.resolve("allow");
  });

  const payload = JSON.parse(await runCommand(run, "printf 'setelah-prompt'")) as CommandPayload;
  equal(payload.status, "done");
  equal(payload.access, "allow");
  ok(payload.stdout.includes("setelah-prompt"));
  equal(labels.length, 1);
  ok(labels[0].includes("Menjalankan perintah"));

  const stored = await terminalDb.getChatTerminalAccess(sessionId);
  equal(stored?.decision, "allow");
  const events = await terminalDb.listChatTerminalAccessEvents(sessionId);
  equal(events.length, 1);
  equal(events[0].decision, "allow");

  // Perintah kedua tidak bertanya lagi.
  const again = JSON.parse(await runCommand(run, "printf 'lagi'")) as CommandPayload;
  equal(again.status, "done");
  equal(labels.length, 1);
});

Deno.test("e2e: not-allow → tidak ada eksekusi, AI diberi alasan", async () => {
  const sessionId = await newSession("Sesi ditolak");
  const marker = `${workspace}/tidak-boleh-ada.txt`;
  const run = fakeRun(sessionId, () => Promise.resolve("deny"));

  const refused = await runCommand(run, `touch ${marker}`);
  ok(refused.startsWith("Error:"), "penolakan harus terbaca model sebagai error");
  ok(refused.includes("not-allow"), "alasan penolakan disertakan");

  // Tidak ada file yang dibuat = perintah benar-benar tidak dieksekusi.
  let exists = true;
  try {
    await Deno.stat(marker);
  } catch {
    exists = false;
  }
  equal(exists, false, "perintah tidak boleh dieksekusi saat akses ditolak");

  const stored = await terminalDb.getChatTerminalAccess(sessionId);
  equal(stored?.decision, "not-allow");

  // Penolakan ikut tercatat (bukan perintah sukses).
  const [record] = await terminalDb.listChatTerminalCommands(sessionId);
  equal(record.status, "rejected");

  // Panggilan berikutnya tidak bertanya lagi, tetap ditolak.
  let promptedAgain = false;
  const run2 = fakeRun(sessionId, () => {
    promptedAgain = true;
    return Promise.resolve("allow" as const);
  });
  const refusedAgain = await runCommand(run2, "printf 'x'");
  ok(refusedAgain.startsWith("Error:"));
  equal(promptedAgain, false);

  // Pengguna mengubah keputusan lewat API/DB → perintah berikutnya jalan.
  await terminalDb.setChatTerminalAccess(sessionId, "allow", {
    actor: "user",
    reason: "Diizinkan manual",
  });
  const allowed = JSON.parse(await runCommand(run2, "printf 'sekarang-boleh'")) as CommandPayload;
  equal(allowed.status, "done");
  ok(allowed.stdout.includes("sekarang-boleh"));

  // Revoke: perintah berikutnya langsung diblok lagi.
  await terminalDb.setChatTerminalAccess(sessionId, "not-allow", {
    actor: "user",
    reason: "Dicabut",
  });
  const revoked = await runCommand(run2, "printf 'tidak-boleh'");
  ok(revoked.startsWith("Error:"));
  ok(revoked.includes("not-allow"));

  const audit = await terminalDb.listChatTerminalAccessEvents(sessionId);
  equal(audit.length, 3);
  equal(audit[0].decision, "not-allow");
  equal(audit[0].reason, "Dicabut");
  equal(audit[1].decision, "allow");
  equal(audit[2].decision, "not-allow");
  equal(audit[2].reason, "Ditolak lewat prompt chat");
});

Deno.test("e2e: run tanpa kanal prompt (headless) tidak mengeksekusi apa pun", async () => {
  const sessionId = await newSession("Sesi headless");
  const run = fakeRun(sessionId, null);
  const refused = await runCommand(run, "printf 'tidak-jalan'");
  ok(refused.startsWith("Error:"));
  ok(refused.includes("tidak ada UI"));
  equal(await terminalDb.getChatTerminalAccess(sessionId), null);
});

/* -------------------------------------------------------------------------- *
 * Timeout, isolate terminated, isolasi antar sesi
 * -------------------------------------------------------------------------- */

Deno.test("timeout: perintah dihentikan dan error-nya jelas", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi timeout");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");
  const run = fakeRun(sessionId);

  const startedAt = Date.now();
  const payload = JSON.parse(
    await runCommand(run, "sleep 30", { timeoutMs: 1000 }),
  ) as CommandPayload;
  const elapsed = Date.now() - startedAt;

  equal(payload.status, "timeout");
  equal(payload.timedOut, true);
  ok(payload.error?.includes("batas waktu"), "error harus menyebut timeout");
  ok(elapsed < 15_000, "perintah tidak boleh menggantung sampai selesai");

  const [record] = await terminalDb.listChatTerminalCommands(sessionId);
  equal(record.status, "timeout");
  ok(record.exit_code !== 0, "exit code proses yang dibunuh tidak boleh 0");
  ok(record.error?.includes("batas waktu"));
});

Deno.test("isolate terminated: perintah ditolak, lalu isolate dibuat ulang", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi terminate");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");
  const run = fakeRun(sessionId);

  const first = JSON.parse(await runCommand(run, "printf 'awal'")) as CommandPayload;
  const oldIsolate = isolateMod.getChatIsolate(sessionId)!;
  equal(oldIsolate.id, first.isolate);

  // Isolate yang sudah terminated menolak perintah dengan error jelas.
  isolateMod.terminateChatIsolate(sessionId, "Reset pengguna");
  const direct = await isolateMod.runCommandInIsolate(oldIsolate, { command: "printf 'x'" });
  equal(direct.status, "error");
  ok(direct.error?.includes("dihentikan"));
  equal(direct.exitCode, null);

  // Tool membuat isolate baru dan perintah berikutnya tetap jalan.
  const second = JSON.parse(await runCommand(run, "printf 'baru'")) as CommandPayload;
  equal(second.status, "done");
  ok(second.stdout.includes("baru"));
  ok(second.isolate !== first.isolate, "isolate baru harus punya id baru");
  equal(isolateMod.getChatIsolate(sessionId)!.status, "ready");

  const records = await terminalDb.listChatTerminalCommands(sessionId);
  equal(records.filter((row) => row.status === "done").length, 2);
});

Deno.test("dua sesi chat tidak berbagi isolate", async () => {
  isolateMod.terminateAllChatIsolates();
  const a = await newSession("Sesi A");
  const b = await newSession("Sesi B");
  await terminalDb.setChatTerminalAccess(a, "allow");
  await terminalDb.setChatTerminalAccess(b, "allow");

  const payloadA = JSON.parse(
    await runCommand(fakeRun(a), "printf 'dari-a'"),
  ) as CommandPayload;
  const payloadB = JSON.parse(
    await runCommand(fakeRun(b), "printf 'dari-b'"),
  ) as CommandPayload;

  ok(payloadA.isolate !== payloadB.isolate);
  equal(payloadA.session, a);
  equal(payloadB.session, b);
  equal(isolateMod.getChatIsolate(a)?.status, "ready");
  equal(isolateMod.getChatIsolate(b)?.status, "ready");

  // Output pencatatan tidak tercampur antar sesi.
  const commandsA = await terminalDb.listChatTerminalCommands(a);
  const commandsB = await terminalDb.listChatTerminalCommands(b);
  ok(commandsA.every((row) => row.session_id === a));
  ok(commandsB.every((row) => row.session_id === b));
  equal(commandsA.length, 1);
  equal(commandsB.length, 1);
});

/* -------------------------------------------------------------------------- *
 * Streaming + aktivitas isolate
 * -------------------------------------------------------------------------- */

Deno.test("isolate: output di-stream ke pemanggil dan tersimpan di buffer aktivitas", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi streaming");
  const { isolate } = isolateMod.ensureChatIsolate({
    sessionId,
    projectId: project.id,
    workspace,
  });

  const chunks: string[] = [];
  const result = await isolateMod.runCommandInIsolate(isolate, {
    command: "echo baris-satu; echo baris-dua",
    onOutput: (chunk) => chunks.push(chunk.text),
  });

  equal(result.status, "done");
  ok(chunks.length > 0, "output harus di-stream, bukan hanya di akhir");
  ok(chunks.join("").includes("baris-dua"));
  ok(isolate.buffer.raw().includes("baris-satu"));
  equal(
    isolateMod.serializeChatIsolate(isolate).buffered > 0,
    true,
    "aktivitas isolate bisa diinspeksi",
  );
});

Deno.test("isolate: output raksasa dipotong, ekornya dipertahankan", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi output besar");
  const { isolate } = isolateMod.ensureChatIsolate({
    sessionId,
    projectId: project.id,
    workspace,
  });

  const result = await isolateMod.runCommandInIsolate(isolate, {
    command: "yes 'padding-padding-padding' | head -n 4000",
    maxOutputChars: 2_000,
  });
  equal(result.status, "done");
  equal(result.truncated, true);
  ok(result.stdout.length <= 2_000);
  ok(result.stdout.includes("padding"));
});

/* -------------------------------------------------------------------------- *
 * Round-trip DB: keputusan + audit
 * -------------------------------------------------------------------------- */

Deno.test("db: keputusan akses per sesi + audit perubahannya", async () => {
  const sessionId = await newSession("Sesi audit");
  equal(await terminalDb.getChatTerminalAccess(sessionId), null);

  await terminalDb.setChatTerminalAccess(sessionId, "allow", { actor: "user", reason: "awal" });
  const allowed = await terminalDb.getChatTerminalAccess(sessionId);
  equal(allowed?.decision, "allow");
  equal(allowed?.decided_by, "user");

  await terminalDb.setChatTerminalAccess(sessionId, "not-allow", {
    actor: "user",
    reason: "revoke",
  });
  const revoked = await terminalDb.getChatTerminalAccess(sessionId);
  equal(revoked?.decision, "not-allow");

  const events = await terminalDb.listChatTerminalAccessEvents(sessionId);
  equal(events.length, 2);
  equal(events[0].decision, "not-allow");
  equal(events[0].reason, "revoke");
  equal(events[1].decision, "allow");
  equal(events[1].reason, "awal");

  equal(terminalDb.normalizeTerminalAccessDecision("ALLOW"), "allow");
  equal(terminalDb.normalizeTerminalAccessDecision("deny"), "not-allow");
  equal(terminalDb.normalizeTerminalAccessDecision("not_allow"), "not-allow");
  equal(terminalDb.normalizeTerminalAccessDecision("entah"), null);
});

Deno.test("db: hapus sesi ikut membersihkan akses + riwayat perintah", async () => {
  isolateMod.terminateAllChatIsolates();
  const sessionId = await newSession("Sesi hapus");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");
  await runCommand(fakeRun(sessionId), "printf 'hapus'");

  equal((await terminalDb.listChatTerminalCommands(sessionId)).length, 1);
  await db.deleteChatSession(sessionId);
  equal((await terminalDb.listChatTerminalCommands(sessionId)).length, 0);
  equal(await terminalDb.getChatTerminalAccess(sessionId), null);
  equal((await terminalDb.listChatTerminalAccessEvents(sessionId)).length, 0);
});

Deno.test("tool: perintah kosong / tanpa workspace ditolak dengan pesan jelas", async () => {
  const sessionId = await newSession("Sesi validasi");
  await terminalDb.setChatTerminalAccess(sessionId, "allow");

  const empty = await runCommand(fakeRun(sessionId), "   ");
  ok(empty.startsWith("Error:"));
  ok(empty.includes("command"));

  const noWorkspace = await executeTool(
    { ...fakeRun(sessionId), workspace: null } as Run,
    {
      id: "no-workspace",
      name: "run_terminal_command",
      arguments: JSON.stringify({ command: "echo hi" }),
    },
  );
  ok(noWorkspace.startsWith("Error:"));
  ok(noWorkspace.includes("workspace"));

  const noSession = await executeTool(
    { ...fakeRun(sessionId), sessionId: "" } as Run,
    {
      id: "no-session",
      name: "run_terminal_command",
      arguments: JSON.stringify({ command: "echo hi" }),
    },
  );
  ok(noSession.startsWith("Error:"));
  ok(noSession.includes("sessionId"));
});

/* -------------------------------------------------------------------------- *
 * Route: konfigurasi akses + riwayat perintah per sesi chat
 * -------------------------------------------------------------------------- */

Deno.test("route: GET/PUT terminal-access + GET terminal-commands", async () => {
  const routes = await import("../src/server/routes/chat-terminal.ts");
  const { appToken } = await import("../src/server/session.ts");
  const sessionId = await newSession("Sesi route");
  const headers = { "x-app-token": appToken() };
  const base = `/api/projects/${project.id}/chat/sessions/${sessionId}`;

  const read = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1${base}/terminal-access`, { headers }),
  );
  ok(read);
  equal(read.status, 200);
  const initial = await read.json() as { access: unknown; events: unknown[] };
  equal(initial.access, null);
  equal(initial.events.length, 0);

  const put = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1${base}/terminal-access`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow" }),
    }),
  );
  ok(put);
  equal(put.status, 200);
  const saved = await put.json() as { access: { decision: string } };
  equal(saved.access.decision, "allow");

  // Perintah dijalankan → riwayatnya bisa dibaca lewat route.
  await runCommand(fakeRun(sessionId), "printf 'lewat-route'");
  const history = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1${base}/terminal-commands`, { headers }),
  );
  ok(history);
  equal(history.status, 200);
  const payload = await history.json() as {
    commands: Array<{ status: string; exitCode: number; output: string }>;
    isolate: { status: string };
  };
  equal(payload.commands.length, 1);
  equal(payload.commands[0].status, "done");
  equal(payload.commands[0].exitCode, 0);
  ok(payload.commands[0].output.includes("lewat-route"));
  equal(payload.isolate.status, "ready");

  // Revoke lewat route → perintah berikutnya langsung diblok.
  const revoke = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1${base}/terminal-access`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ decision: "not-allow" }),
    }),
  );
  ok(revoke);
  const revoked = await revoke.json() as { access: { decision: string } };
  equal(revoked.access.decision, "not-allow");
  const refused = await runCommand(fakeRun(sessionId), "printf 'x'");
  ok(refused.startsWith("Error:"));

  // Nilai decision tidak dikenal ditolak 400.
  const bad = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1${base}/terminal-access`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ decision: "mungkin" }),
    }),
  );
  ok(bad);
  equal(bad.status, 400);

  // Path bukan milik modul ini → null (rantai handler di main.ts lanjut).
  const other = await routes.handleChatTerminalRequest(
    new Request(`http://127.0.0.1/api/projects/${project.id}/files`, { headers }),
  );
  equal(other, null);
});
