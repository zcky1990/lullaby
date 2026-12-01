import type { ChatStep } from "@/lib/api";

/**
 * Proses berpikir model (`kind: "thinking"`) dipisahkan dari langkah aksi
 * (tool / approval / permission / assistant) supaya UI bisa menampilkannya
 * sebagai satu blok collapsible, bukan deretan baris yang sama dengan tool.
 *
 * Semua fungsi di sini murni (tanpa React) agar mudah dites.
 */

/** true bila langkah hanya berisi proses berpikir model. */
export function isThinkingStep(step: ChatStep): boolean {
  return step.kind === "thinking";
}

export interface ChatStepGroups {
  thinking: ChatStep[];
  actions: ChatStep[];
}

/** Pisahkan langkah berpikir dari langkah aksi, urutan asli dipertahankan. */
export function splitSteps(steps: ChatStep[]): ChatStepGroups {
  const thinking: ChatStep[] = [];
  const actions: ChatStep[] = [];
  for (const step of steps) {
    if (isThinkingStep(step)) thinking.push(step);
    else actions.push(step);
  }
  return { thinking, actions };
}

export interface ThinkingSummary {
  /** Jumlah langkah berpikir. */
  count: number;
  /** Masih ada langkah berstatus `running`. */
  running: boolean;
  /** Ada error dan tidak ada lagi yang berjalan. */
  error: boolean;
  /** Selisih `ts` langkah pertama dan terakhir (0 bila tidak diketahui). */
  durationMs: number;
  /** Judul langkah terakhir — dipakai sebagai ringkasan saat panel tertutup. */
  lastTitle: string | undefined;
}

export function summarizeThinking(steps: ChatStep[]): ThinkingSummary {
  if (steps.length === 0) {
    return { count: 0, running: false, error: false, durationMs: 0, lastTitle: undefined };
  }
  let running = false;
  let failed = false;
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const step of steps) {
    if (step.status === "running") running = true;
    if (step.status === "error") failed = true;
    if (Number.isFinite(step.ts)) {
      first = Math.min(first, step.ts);
      last = Math.max(last, step.ts);
    }
  }
  return {
    count: steps.length,
    running,
    error: failed && !running,
    durationMs: Number.isFinite(first) && Number.isFinite(last) ? Math.max(0, last - first) : 0,
    lastTitle: steps[steps.length - 1]?.title,
  };
}

/**
 * Default buka/tutup panel: terbuka selama model masih berpikir, menutup
 * sendiri setelah selesai supaya transkrip tidak tertutup teks delta.
 */
export function defaultThinkingOpen(summary: ThinkingSummary): boolean {
  return summary.running;
}

/**
 * Id run untuk mengikat toggle manual pengguna. Selama satu run nilainya
 * stabil (berbasis `ts` langkah pertama), jadi pilihan pengguna tidak
 * ter-reset setiap langkah baru; run berikutnya kembali ke default.
 */
export function thinkingRunSignature(steps: ChatStep[]): string {
  return String(steps[0]?.ts ?? 0);
}

/** Durasi ringkas: `0s`, `<1s`, `12s`, `1m 05s`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  if (ms < 1000) return "<1s";
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
