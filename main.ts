import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";
import {
  clearInstanceFile,
  probeInstance,
  readInstanceFile,
  requestOpenWindow,
  writeInstanceFile,
} from "./src/core/instance.ts";
import { setAppAddress } from "./src/server/api-client/send.ts";
import { createMainWindow, requestAppClose, showMainWindow } from "./src/desktop/window.ts";
import { isAuthorized, json } from "./src/server/http.ts";
import { appToken } from "./src/server/session.ts";
import { handleAppTerminalRequest } from "./src/server/routes/app-terminal.ts";
import { handleBackupRequest } from "./src/server/routes/backup.ts";
import { handleChatReviewRequest } from "./src/server/routes/chat-review.ts";
import { handleChatRunRequest } from "./src/server/routes/chat-runs.ts";
import { handleDocStudioRequest } from "./src/server/routes/doc-studio.ts";
import { handleGithubPrRequest } from "./src/server/routes/github-pr.ts";
import { handleGitActionRequest } from "./src/server/routes/git-actions.ts";
import { handleGitFileViewRequest } from "./src/server/routes/git-file-view.ts";
import { handleLlmCatalogRequest } from "./src/server/routes/llm-catalog.ts";
import { handlePreviewRequest } from "./src/server/routes/preview.ts";
import { handleReportsRequest } from "./src/server/routes/reports.ts";
import { handleTicketGraphRequest } from "./src/server/routes/ticket-graph.ts";
import { handleTemplatesRequest } from "./src/server/templates.ts";
import { handleTerminalRequest } from "./src/server/routes/terminal.ts";
import { handleRequest as handleCoreRequest } from "./src/server/router.ts";

/**
 * Single-instance (BG-3): instance lain mungkin masih hidup — mis. window-nya
 * baru saja disembunyikan ke tray sementara run chat masih berjalan. Membuka
 * server kedua berarti dua penulis SQLite ke `data.db` yang sama, jadi proses
 * ini hanya meminta instance lama menampilkan window-nya lalu keluar.
 *
 * Pemeriksaan ini harus jalan **sebelum** `bootstrap()` (yang membuka DB).
 */
const existing = readInstanceFile();
if (existing) {
  if (await probeInstance(existing)) {
    const shown = await requestOpenWindow(existing);
    console.log(
      shown
        ? `Lullaby sudah berjalan di proses ${existing.pid}: window-nya ditampilkan.`
        : `Lullaby sudah berjalan di proses ${existing.pid}.`,
    );
    Deno.exit(0);
  }
  // Berkas basi (proses mati / port dipakai hal lain): hapus lalu start normal.
  clearInstanceFile();
}

await bootstrap();

function listenOptions(): Deno.ServeTcpOptions {
  const raw = Deno.env.get("DENO_SERVE_ADDRESS");
  if (raw) {
    const idx = raw.lastIndexOf(":");
    const port = Number(raw.slice(idx + 1));
    if (Number.isFinite(port) && port > 0) {
      return { hostname: "127.0.0.1", port };
    }
  }
  return { hostname: "127.0.0.1" };
}

const opts = listenOptions();
createMainWindow({ title: "Lullaby" });

const server = Deno.serve(
  opts,
  async (req) => {
    // Frameless close workaround: never win.close() — HTTP /quit → Deno.exit(0).
    // REL-3: selama ada run chat yang berjalan, `/quit` memarkir window dulu
    // (minimize/hide) supaya run bisa selesai. Pakai `?force=1` untuk keluar
    // sekarang juga (dipakai tombol "Quit anyway").
    const url = new URL(req.url);
    const { pathname } = url;
    if (pathname === "/quit" && (req.method === "GET" || req.method === "POST")) {
      const force = ["1", "true", "yes"].includes(
        (url.searchParams.get("force") ?? "").toLowerCase(),
      );
      const parked = requestAppClose({ force });
      return new Response(parked ? "Running in background..." : "Closing...", {
        headers: { "content-type": "text/plain" },
      });
    }

    // BG-3: dipakai proses kedua (instance.json) untuk meminta instance ini
    // menampilkan window yang mungkin sedang disembunyikan ke tray.
    if (pathname === "/api/instance/open-window") {
      if (req.method.toUpperCase() !== "POST") {
        return json({ error: "method_not_allowed" }, 405);
      }
      if (!isAuthorized(req)) return json({ error: "unauthorized" }, 401);
      return json({ ok: showMainWindow() });
    }

    // PREVIEW-01: `/preview/<projectId>/<path>` menyajikan aset workspace apa
    // adanya (bukan JSON) supaya `<iframe>` bisa memuat HTML + aset relatifnya.
    // Didaftarkan **sebelum** router inti agar tidak tertelan SPA fallback
    // `serveAsset()`; sengaja di luar prefix `/api` karena bukan JSON API.
    //
    // LLM-CATALOG: `/api/llm/catalog[/:providerId]` juga didaftarkan di sini
    // supaya `router.ts` (yang memetakan `/api/llm/:id`) tidak perlu diubah.
    //
    // REPORTS: `/api/reports/timeline` + `/api/reports/daily` (timeline aktivitas
    // & sleep report) mengikuti pola yang sama.
    //
    // GIT-FILE-VIEW (VSX-8): dua sisi isi file + `git diff --unified=0` untuk
    // diff editor Monaco (tab Git) dan gutter editor.
    //
    // GITHUB-PR (PROD-4): `/api/projects/:id/github/pull-request` — buat PR dari
    // tombol "Buat PR" (tab Git + tab Review) dan baca status/checks PR.
    //
    // TEMPLATES (PROD-7): `GET /api/templates` + `POST /api/projects/from-template`
    // (juga `POST /api/projects` yang membawa `templateId`).
    //
    // TICKET-GRAPH (PROD-8): `GET /api/projects/:id/ticket-graph` (node/edge
    // dependensi + jalur kritis) dan `POST /api/projects/:id/ticket-breakdown`
    // (PRD → epic/story dalam satu batch transaksional).
    //
    // APP-TERMINAL: `/api/app-terminal` (WS) + `/api/app-terminals[/:id]` +
    // `/api/settings/app-terminal` — sesi terminal milik aplikasi (tanpa project),
    // dimatikan kecuali sakelar `app_terminal_enabled` aktif.
    return (await handleChatRunRequest(req)) ??
      (await handleChatReviewRequest(req)) ??
      (await handleDocStudioRequest(req)) ??
      (await handleTerminalRequest(req)) ??
      (await handleAppTerminalRequest(req)) ??
      (await handleBackupRequest(req)) ??
      (await handleGitActionRequest(req)) ??
      (await handleGitFileViewRequest(req)) ??
      (await handleGithubPrRequest(req)) ??
      (await handlePreviewRequest(req)) ??
      (await handleLlmCatalogRequest(req)) ??
      (await handleReportsRequest(req)) ??
      (await handleTicketGraphRequest(req)) ??
      (await handleTemplatesRequest(req)) ??
      await handleCoreRequest(req);
  },
);

// Guard SSRF (LOCAL-7AD9D7): API aplikasi sendiri selalu diblok sebagai target.
if (server.addr.transport === "tcp") {
  setAppAddress({ hostname: server.addr.hostname, port: server.addr.port });
  // BG-3: penanda instance untuk proses berikutnya (dihapus saat exit).
  writeInstanceFile({
    pid: Deno.pid,
    port: server.addr.port,
    token: appToken(),
    startedAt: new Date().toISOString(),
  });
}
bootstrapBackground();

console.log(`Lullaby listening on 127.0.0.1:${opts.port ?? "(auto)"}`);
