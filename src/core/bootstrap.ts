import {
  appendEvent,
  getAppSetting,
  getDb,
  markInterruptedWorkflowRuns,
  pruneEvents,
} from "../db/db.ts";
import { ensureChatSessionTombstones } from "../db/chat-tombstones.ts";
import { ensureApiClientTables } from "../db/api-client.ts";
import { ensureProjectContextTables } from "../db/project-memories.ts";
import { migratePlaintextSecrets } from "../secrets/migrate.ts";
import {
  CHAT_BACKGROUND_MODE_KEY,
  KEEP_RUNNING_ON_CLOSE_KEY,
  parseChatBackgroundMode,
  parseKeepRunningOnClose,
  setChatBackgroundMode,
  setKeepRunningOnClose,
} from "../server/chat/background.ts";
import { readChatToolsSettings } from "../server/chat/settings.ts";
import { rehydrateChatRuns } from "../server/chat/persist.ts";
import { installDefaultSkills } from "../server/skills.ts";
import { startWorkflowScheduler } from "../server/workflow/scheduler.ts";
import { log } from "./logger.ts";
import { appDataDir, ensureAppDataDir } from "./paths.ts";

/**
 * Blocking work required before the HTTP server / window can open.
 *
 * BG-12: jaga tetap sependek mungkin — apa pun yang tidak dibutuhkan untuk
 * permintaan pertama ada di `bootstrapBackground()` supaya `instance.json`
 * (yang ditunggu window thin client) cepat ditulis.
 */
export async function bootstrap(): Promise<void> {
  await ensureAppDataDir();
  await getDb();
  try {
    // Tabel Menu API (api_collections/api_requests/api_environments) — LOCAL-9223A1.
    await ensureApiClientTables();
  } catch (error) {
    log.warn("api client tables skipped", { error: String(error) });
  }
  try {
    // NEXT-2: tabel memori project + sakelar "Project rules" (LOCAL-78B1CF).
    await ensureProjectContextTables();
  } catch (error) {
    log.warn("project context tables skipped", { error: String(error) });
  }
  try {
    // Trigger tombstone: sesi chat Cursor yang dihapus user tidak di-import ulang
    // dari SDK Cursor pada `GET /chat/sessions` berikutnya.
    await ensureChatSessionTombstones();
  } catch (error) {
    log.warn("cursor chat tombstones skipped", { error: String(error) });
  }
  try {
    await migratePlaintextSecrets();
  } catch (error) {
    log.warn("secrets migration skipped", { error: String(error) });
  }
  try {
    await readChatToolsSettings();
  } catch (error) {
    log.warn("chat tools settings load skipped", { error: String(error) });
  }
  try {
    // REL-3: kebijakan "tutup window tapi run tetap jalan". Dibaca di sini karena
    // lapisan desktop (`src/desktop/window.ts`) tidak boleh menyentuh SQLite.
    setKeepRunningOnClose(
      parseKeepRunningOnClose(await getAppSetting(KEEP_RUNNING_ON_CLOSE_KEY)),
    );
    // BG-2: `off` | `park` | `background`. Tidak di-set = diturunkan dari
    // `keepRunningOnClose` (aktif → park), jadi instalasi lama tidak berubah.
    setChatBackgroundMode(
      parseChatBackgroundMode(await getAppSetting(CHAT_BACKGROUND_MODE_KEY)),
    );
  } catch (error) {
    log.warn("keep-running-on-close setting skipped", { error: String(error) });
  }
  try {
    // Run chat yang terputus ditandai `interrupted` lalu dimuat ulang agar tab
    // Review tetap bisa me-revert perubahan yang sudah diterapkan ke disk.
    const restored = await rehydrateChatRuns();
    if (restored > 0) log.info("restored chat runs", { runs: restored });
  } catch (error) {
    log.warn("chat run rehydration skipped", { error: String(error) });
  }
  startWorkflowScheduler();
  log.info("bootstrap complete", { dataDir: appDataDir() });
}

/**
 * Non-blocking work that must not delay first paint / listen.
 *
 * BG-12: pemeliharaan yang tidak dibutuhkan untuk permintaan pertama (prune
 * event, penanda run workflow yang terputus, pembersihan worktree agent yatim,
 * instalasi skill bawaan, event `app.started`) dipindah ke sini. Sebelumnya
 * semuanya memblokir `bootstrap()` sehingga daemon menulis `instance.json`
 * (dan window thin client tampil) beberapa detik lebih lambat.
 */
export function bootstrapBackground(): void {
  void (async () => {
    try {
      await pruneEvents(1000);
      await markInterruptedWorkflowRuns();
      await appendEvent("app.started", { dataDir: appDataDir() });
    } catch (error) {
      log.warn("background maintenance skipped", { error: String(error) });
    }
  })();

  void (async () => {
    try {
      // NEXT-6: buang worktree agent yatim (sisa crash / record run sudah hilang).
      // Worktree yang masih dirujuk `chat_runs` dipertahankan supaya diff-nya bisa
      // di-merge setelah restart; dijalankan sesudah `rehydrateChatRuns()`.
      const { cleanupOrphanAgentWorktrees } = await import("../server/chat/worktree.ts");
      const cleaned = await cleanupOrphanAgentWorktrees();
      if (cleaned.removed.length || cleaned.prunedDirs) {
        log.info("pruned orphan agent worktrees", {
          removed: cleaned.removed.length,
          branches: cleaned.branches.length,
          prunedDirs: cleaned.prunedDirs,
        });
      }
    } catch (error) {
      log.warn("agent worktree cleanup skipped", { error: String(error) });
    }
  })();

  void (async () => {
    try {
      const installedSkills = await installDefaultSkills();
      if (installedSkills.length > 0) {
        log.info("installed default skills", { skills: installedSkills });
      }
    } catch (error) {
      log.warn("default skill install skipped", { error: String(error) });
    }
  })();

  void (async () => {
    try {
      const { listProjects } = await import("../db/db.ts");
      const { pruneProjectWorkflowCaches } = await import("../server/workflow/cache.ts");
      const projects = await listProjects();
      let removed = 0;
      for (const project of projects) {
        removed += await pruneProjectWorkflowCaches({
          id: project.id,
          name: project.name,
          workspace_path: project.workspace_path,
        });
      }
      if (removed > 0) log.info("pruned workflow caches", { removed });
    } catch (error) {
      log.warn("workflow cache prune skipped", { error: String(error) });
    }
  })();

  void (async () => {
    try {
      // Explorer auto-refresh: `Deno.watchFs` per workspace → event `workspace.fs`.
      const { startWorkspaceWatchers } = await import("../server/fs-watch.ts");
      startWorkspaceWatchers();
    } catch (error) {
      log.warn("workspace watcher skipped", { error: String(error) });
    }
  })();
}
