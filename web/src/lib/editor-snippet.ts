/**
 * Referensi ringkas untuk seleksi dari tab editor (Monaco).
 *
 * Masalah: saat pengguna memblok baris 1–10 di tab file lalu menekan Ctrl/Cmd+C
 * dan paste ke composer chat, puluhan baris kode ikut masuk ke kotak pesan dan
 * transkrip — chat jadi panjang dan sulit dibaca.
 *
 * Solusi: paste di composer dibandingkan dengan **seleksi editor yang sedang
 * aktif** (didaftarkan lewat `registerSelectionProvider` di
 * `lib/selection-to-chat.ts`). Kalau isinya sama, yang disisipkan hanya
 * referensi ringkas `path/file.ts:1-10`, sedangkan isi kode tetap dikirim ke
 * model sebagai lampiran teks (chip kecil di composer). Jadi transkrip tetap
 * padat tapi model tetap menerima kode persis seperti yang diblok.
 *
 * Jalur kedua yang memakai modul ini adalah `Cmd/Ctrl+L` ("Add to chat"):
 * `planAutoAddToChat()` mengubah seleksi aktif jadi token yang sama, sehingga
 * shortcut itu berperilaku sama ringkasnya dengan paste (tanpa dialog).
 *
 * Opt-out paste: **Shift+Paste** selalu menempel teks mentah.
 */
import { listSelectionSnapshots } from "@/lib/selection-to-chat";

export interface EditorSnippet {
  /** Path relatif workspace (judul tab editor). */
  path: string;
  /** Baris awal seleksi (1-based). */
  startLine: number;
  /** Baris akhir seleksi (1-based, inklusif). */
  endLine: number;
  /** Isi seleksi apa adanya; dipakai sebagai lampiran teks untuk model. */
  text: string;
}

/** Kandidat seleksi dari satu editor/preview. */
export interface EditorSelectionCandidate {
  text: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  /** `true` bila editor ini yang sedang fokus (diprioritaskan saat split view). */
  focused?: boolean;
}

/** Opsi pencocokan seleksi ↔ teks. */
export interface MatchOptions {
  /**
   * Abaikan indentasi di awal baris.
   *
   * Dipakai jalur `Cmd/Ctrl+L`: `readEditorSelection()` memangkas spasi/newline
   * di tepi seleksi (baris pertama jadi tidak berindentasi), sedangkan isi
   * seleksi di Monaco tetap apa adanya. Paste tidak memakai opsi ini supaya
   * teks lain yang hanya berbeda indentasi tidak salah dikenali.
   */
  ignoreIndent?: boolean;
}

/** Seleksi lebih besar dari ini tidak dianggap snippet ringkas. */
export const MAX_SNIPPET_CHARS = 400_000;

/**
 * Samakan CRLF/CR dan buang spasi/tab di ujung baris serta newline di awal/akhir.
 * Clipboard Windows bisa memakai `\r\n`, sedangkan Monaco memakai `\n`.
 */
export function normalizeClipboardText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "");
}

function comparable(value: string, ignoreIndent: boolean): string {
  const normalized = normalizeClipboardText(value);
  return ignoreIndent ? normalized.replace(/^[ \t]+/gm, "") : normalized;
}

function toLine(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : 1;
}

/**
 * Cocokkan teks yang ditempel dengan salah satu kandidat seleksi (murni, mudah
 * diuji). Kandidat dari editor yang sedang fokus menang bila teksnya sama —
 * penting saat split view punya dua seleksi identik.
 */
export function matchSnippetCandidate(
  pasted: string,
  candidates: EditorSelectionCandidate[],
  options: MatchOptions = {},
): EditorSnippet | null {
  const ignoreIndent = options.ignoreIndent === true;
  const normalized = comparable(pasted, ignoreIndent);
  if (!normalized || normalized.length > MAX_SNIPPET_CHARS) return null;
  let fallback: EditorSnippet | null = null;
  for (const candidate of candidates) {
    const path = candidate.path?.trim() ?? "";
    const startLine = candidate.startLine;
    const endLine = candidate.endLine;
    if (!path || startLine === undefined || endLine === undefined) continue;
    if (comparable(candidate.text, ignoreIndent) !== normalized) continue;
    const first = toLine(startLine);
    const last = toLine(endLine);
    const snippet: EditorSnippet = {
      path,
      startLine: Math.min(first, last),
      endLine: Math.max(first, last),
      text: candidate.text,
    };
    if (candidate.focused) return snippet;
    if (!fallback) fallback = snippet;
  }
  return fallback;
}

/**
 * Cocokkan teks yang ditempel dengan seleksi editor yang sedang aktif.
 * Mengembalikan `null` bila tidak ada yang cocok, sehingga paste biasa tetap
 * apa adanya (termasuk seleksi preview markdown yang tidak punya path/baris).
 */
export function matchEditorSnippet(
  pasted: string,
  options: MatchOptions = {},
): EditorSnippet | null {
  const candidates: EditorSelectionCandidate[] = listSelectionSnapshots().map((snapshot) => ({
    text: snapshot.text,
    path: snapshot.path,
    startLine: snapshot.startLine,
    endLine: snapshot.endLine,
    focused: snapshot.focused,
  }));
  return matchSnippetCandidate(pasted, candidates, options);
}

/** Label ringkas: `src/file.ts:1-10` (satu baris cukup `src/file.ts:7`). */
export function snippetLabel(
  snippet: Pick<EditorSnippet, "path" | "startLine" | "endLine">,
): string {
  if (snippet.startLine === snippet.endLine) return `${snippet.path}:${snippet.startLine}`;
  return `${snippet.path}:${snippet.startLine}-${snippet.endLine}`;
}

export interface SnippetInsertion {
  text: string;
  /** Posisi caret setelah token disisipkan. */
  caret: number;
}

/**
 * Sisipkan label snippet di posisi seleksi textarea tanpa menempelkan huruf:
 * spasi hanya ditambahkan bila memang diperlukan.
 */
export function insertSnippetToken(
  current: string,
  start: number,
  end: number,
  token: string,
): SnippetInsertion {
  const safeStart = Math.max(0, Math.min(start, current.length));
  const safeEnd = Math.max(safeStart, Math.min(end, current.length));
  const before = current.slice(0, safeStart);
  const after = current.slice(safeEnd);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const tail = after && !/^[\s,.;:!?)\]}]/.test(after) ? " " : "";
  const inserted = `${lead}${token}${tail}`;
  return {
    text: `${before}${inserted}${after}`,
    caret: before.length + inserted.length,
  };
}

export interface AutoAddToChatPlan {
  /** Token ringkas yang dipakai sebagai teks pesan, mis. `src/file-a.ts:1-10`. */
  token: string;
  snippet: EditorSnippet;
}

/**
 * Rencana aksi untuk `Cmd/Ctrl+L` ("Add to chat") dari tab editor: **tanpa
 * dialog**, langsung lampirkan seleksi + sisipkan token ringkas ke composer.
 *
 * Pencocokan memakai `ignoreIndent` karena App mengirim seleksi yang sudah
 * di-`trim()` (baris pertama kehilangan indentasi), sedangkan teks di Monaco
 * tetap berindentasi.
 *
 * Hasil `null` berarti seleksi tidak bisa diringkas (tidak punya path/rentang
 * baris — mis. seleksi preview markdown atau seleksi DOM biasa), sehingga
 * pemanggil harus membuka dialog supaya pengguna bisa menulis prompt.
 *
 * Pemakai: `components/AddToChatDialog.tsx` (seam shortcut, karena handler
 * `Cmd/Ctrl+L` di `App.tsx` hanya bisa ditulis lewat script ber-anchor).
 */
export function planAutoAddToChat(selection: string): AutoAddToChatPlan | null {
  const snippet = matchEditorSnippet(selection, { ignoreIndent: true });
  if (!snippet) return null;
  return { token: snippetLabel(snippet), snippet };
}
