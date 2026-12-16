/**
 * Hapus **banyak** sesi chat sekaligus dalam satu transaksi.
 *
 * Modul terpisah dari `db.ts` (pola sama dengan `chat-tombstones.ts`) supaya
 * `db.ts` tidak perlu diubah. Semua sesi terhapus atau tidak sama sekali.
 *
 * Yang ikut dihapus per sesi:
 * - `chat_messages` (transkrip),
 * - `chat_runs` + journal-nya `chat_run_steps` — tanpa ini run `resumable`/
 *   `review` yatim tetap membuka banner "Lanjutkan run" untuk sesi yang sudah
 *   tidak ada,
 * - `chat_sessions` (trigger `chat_sessions_hide_cursor_agent` di
 *   `chat-tombstones.ts` otomatis mencatat tombstone agent Cursor, jadi agent
 *   yang sama tidak di-mirror ulang pada refresh berikutnya).
 *
 * Hanya sesi milik `projectId` yang dihapus: id milik project lain diabaikan
 * (bukan error) supaya endpoint bulk tidak bisa dipakai menghapus data project
 * lain hanya dengan menebak id.
 */
import { getDb } from "./db.ts";

const OWNED_SQL = "SELECT id FROM chat_sessions WHERE project_id = ? AND id = ?";
const RUNS_OF_SESSION_SQL = "SELECT id FROM chat_runs WHERE session_id = ?";

export interface BulkDeleteResult {
  /** id sesi yang benar-benar dihapus (ada dan milik project). */
  deleted: string[];
}

/** Buang duplikat/kosong, pertahankan urutan permintaan. */
function normalizeIds(sessionIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of sessionIds) {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export async function deleteChatSessions(
  projectId: string,
  sessionIds: readonly string[],
): Promise<BulkDeleteResult> {
  const db = await getDb();
  const ids = normalizeIds(sessionIds);
  const owned: string[] = [];
  for (const id of ids) {
    const row = db.prepare(OWNED_SQL).get(projectId, id);
    if (row) owned.push(id);
  }
  if (owned.length === 0) return { deleted: [] };

  db.exec("BEGIN");
  try {
    for (const id of owned) {
      const runIds = (db.prepare(RUNS_OF_SESSION_SQL).all(id) as Array<{ id: string }>).map(
        (row) => row.id,
      );
      for (const runId of runIds) {
        db.prepare("DELETE FROM chat_run_steps WHERE run_id = ?").run(runId);
      }
      db.prepare("DELETE FROM chat_runs WHERE session_id = ?").run(id);
      db.prepare("DELETE FROM chat_messages WHERE session_id = ?").run(id);
      db.prepare("DELETE FROM chat_sessions WHERE id = ?").run(id);
    }
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
  return { deleted: owned };
}
