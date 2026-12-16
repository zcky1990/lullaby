/**
 * BG-4: notifikasi akhir run chat saat **tidak ada yang menonton**.
 *
 * Run chat bisa selesai ketika window sedang diparkir/di-hide ke tray. Karena
 * tidak ada UI yang terlihat, hasilnya dikirim ke channel notifikasi yang sudah
 * ada (Global Settings → Notifications) lewat `broadcastNotification()`.
 *
 * Kapan dikirim ditentukan `shouldNotifyRunEnd()` di `background.ts`
 * (mode bukan `off` **dan** window sedang tersembunyi) — jadi mode `park` /
 * `background` dengan window terlihat tidak menghasilkan notifikasi apa pun.
 * Pengiriman selalu best-effort: kegagalan channel hanya masuk log, tidak
 * pernah menggagalkan atau memperlambat run.
 */
import { getProject } from "../../db/db.ts";
import { log } from "../../core/logger.ts";
import { bounceDock } from "../../desktop/dock.ts";
import { broadcastNotification } from "../notifications/send.ts";
import { shouldNotifyRunEnd } from "./background.ts";
import type { ChatResponse, Run } from "./types.ts";

/** Batas panjang ringkasan jawaban di dalam pesan notifikasi. */
const SUMMARY_MAX = 200;

function summarize(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > SUMMARY_MAX ? `${clean.slice(0, SUMMARY_MAX - 1)}…` : clean;
}

/** Teks notifikasi (murni supaya bisa diuji tanpa DB/jaringan). */
export function runFinishedMessage(
  result: ChatResponse,
  options: { projectName?: string | null } = {},
): string {
  const project = options.projectName?.trim() || "project";
  if (result.status === "error") {
    return `❌ Chat gagal · ${project}: ${summarize(result.error)}`;
  }
  if (result.status === "cancelled") {
    return `⏹ Chat dihentikan · ${project}`;
  }
  if (result.status === "approval_required") {
    return `⏸ Chat menunggu persetujuan · ${project}`;
  }
  const summary = summarize(result.message);
  return summary ? `✅ Chat selesai · ${project}: ${summary}` : `✅ Chat selesai · ${project}`;
}

/**
 * Kirim notifikasi akhir run bila window sedang tersembunyi.
 * Tidak pernah melempar dan tidak menunggu (fire-and-forget).
 *
 * BG-8: saat yang sama ikon Dock/taskbar diberi tanda (`bounceDock()`: bounce
 * di macOS, flash di Windows, urgency hint di Linux) — no-op di runtime tanpa
 * `Deno.dock` (mis. daemon headless atau `deno run`).
 */
export function notifyRunFinished(run: Run, result: ChatResponse): void {
  if (!shouldNotifyRunEnd()) return;
  bounceDock();
  void (async () => {
    try {
      const project = await getProject(run.projectId);
      const projectName = project?.name ?? null;
      const results = await broadcastNotification({
        event: "chat.run.finished",
        text: runFinishedMessage(result, { projectName }),
        projectId: run.projectId,
        ...(projectName ? { projectName } : {}),
        runId: run.id,
      });
      for (const item of results) {
        if (item.ok) continue;
        log.warn("chat run notification failed", {
          channel: item.channelName,
          error: item.error,
          status: item.status,
        });
      }
    } catch (error) {
      log.warn("chat run notification failed", { error: String(error) });
    }
  })();
}
