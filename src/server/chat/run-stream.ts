/**
 * Stream langkah chat milik **run**, bukan milik koneksi HTTP.
 *
 * Masalah yang diselesaikan (REL-3):
 * - Langkah (`ChatStep`) dulu hanya dikirim ke callback `emit` milik request
 *   NDJSON. Begitu window ditutup atau webview direload, callback itu tidak
 *   melakukan apa-apa lagi sehingga UI kehilangan seluruh riwayat langkah run
 *   yang masih berjalan.
 * - Run juga tidak punya cara di-*attach* ulang: `POST /api/projects/:id/chat`
 *   adalah satu-satunya pintu keluar jawaban.
 *
 * Sekarang setiap run punya `RunStream`: ring buffer langkah berseq + daftar
 * subscriber. Polanya sama dengan `TerminalRingBuffer`
 * (`src/server/terminal-sessions.ts`): nomor urut (`seq`) monoton, jadi klien
 * bisa meminta "berikan langkah setelah seq N" saat menempel ulang.
 *
 * Run yang selesai tetap disimpan sebentar di `archived` supaya UI yang dibuka
 * ulang masih bisa memutar langkah terakhir + jawaban akhirnya (`result`).
 */

import type { ChatResponse, ChatStep, ChatStepEvent, Run } from "./types.ts";

/** Batas langkah yang disimpan per run (satu langkah ± 200 byte). */
export const MAX_RUN_STEPS = 400;

/** Berapa lama stream run yang sudah selesai tetap bisa diputar ulang. */
export const ARCHIVED_RUN_TTL_MS = 10 * 60 * 1000;

/** Penerima langkah baru (dipakai route SSE reattach). */
export type RunStepSink = (event: ChatStepEvent) => void;

/** Penerima sinyal "run selesai" (route SSE menutup koneksi di sini). */
export type RunFinishSink = (stream: RunStream) => void;

export interface RunStream {
  runId: string;
  projectId: string;
  sessionId: string;
  /** `seq` langkah terakhir yang pernah dipancarkan. */
  seq: number;
  steps: ChatStepEvent[];
  /** Jumlah langkah yang sudah dibuang dari buffer (gap di awal replay). */
  dropped: number;
  subscribers: Set<RunStepSink>;
  finishSubscribers: Set<RunFinishSink>;
  /** true = run sudah menghasilkan jawaban akhir; tidak ada langkah baru. */
  finished: boolean;
  result?: ChatResponse;
  finishedAt?: number;
  lastActivityAt: number;
  /** Kapan klien terakhir melepas (tidak wajib; hanya untuk diagnosa). */
  detachedAt?: number;
}

export interface RunStepReadOptions {
  /** Ambil langkah dengan `seq > fromSeq`. */
  fromSeq?: number;
  /** Batasi ke N langkah terakhir (dipakai snapshot supaya payload kecil). */
  tailSteps?: number;
}

export interface RunStepReadResult {
  steps: ChatStepEvent[];
  /** `seq` langkah terakhir; kirim sebagai `fromSeq` saat reattach. */
  lastSeq: number;
  /** true = ada langkah yang terpotong (buffer dibuang atau dibatasi `tailSteps`). */
  truncated: boolean;
  dropped: number;
}

const archived = new Map<string, { stream: RunStream; archivedAt: number }>();

/** Stream milik run; dibuat sekali lalu dipakai ulang. */
export function ensureRunStream(run: Run): RunStream {
  if (run.stream) return run.stream;
  const stream: RunStream = {
    runId: run.id,
    projectId: run.projectId,
    sessionId: run.sessionId,
    seq: 0,
    steps: [],
    dropped: 0,
    subscribers: new Set(),
    finishSubscribers: new Set(),
    finished: false,
    lastActivityAt: Date.now(),
  };
  run.stream = stream;
  archived.delete(run.id);
  return stream;
}

function notify(stream: RunStream, event: ChatStepEvent): void {
  for (const sink of [...stream.subscribers]) {
    try {
      sink(event);
    } catch {
      stream.subscribers.delete(sink);
    }
  }
}

/**
 * Catat satu langkah: beri nomor urut, simpan ke ring buffer, lalu siarkan.
 * Mengembalikan event lengkap (dengan `seq`) untuk diteruskan ke `run.emit`
 * maupun bus.
 */
export function pushRunStep(
  run: Run,
  step: Omit<ChatStep, "ts"> & { ts?: number },
): ChatStepEvent {
  const stream = ensureRunStream(run);
  const seq = stream.seq + 1;
  stream.seq = seq;
  const event: ChatStepEvent = {
    ...step,
    ts: step.ts ?? Date.now(),
    seq,
    runId: run.id,
    projectId: run.projectId,
    sessionId: run.sessionId,
  };
  stream.steps.push(event);
  const overflow = stream.steps.length - MAX_RUN_STEPS;
  if (overflow > 0) {
    stream.steps.splice(0, overflow);
    stream.dropped += overflow;
  }
  stream.lastActivityAt = event.ts;
  notify(stream, event);
  return event;
}

/**
 * BG-6: isi ulang ring buffer dari journal (`chat_run_steps`) saat run
 * di-resume, supaya UI yang menempel ulang (`fromSeq=0`) tetap melihat langkah
 * lama. Sengaja tidak menyiarkan apa pun dan tidak menulis journal lagi.
 */
export function restoreRunStream(run: Run, events: ChatStepEvent[]): RunStream {
  const stream = ensureRunStream(run);
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  stream.steps = ordered.slice(-MAX_RUN_STEPS);
  stream.dropped = Math.max(0, ordered.length - stream.steps.length);
  stream.seq = ordered.reduce((max, event) => Math.max(max, event.seq ?? 0), 0);
  stream.lastActivityAt = Date.now();
  return stream;
}

export function subscribeRunSteps(stream: RunStream, sink: RunStepSink): () => void {
  stream.subscribers.add(sink);
  return () => {
    stream.subscribers.delete(sink);
  };
}

/** Daftarkan penerima sinyal selesai; langsung dipanggil bila sudah selesai. */
export function subscribeRunFinish(stream: RunStream, sink: RunFinishSink): () => void {
  if (stream.finished) {
    sink(stream);
    return () => {};
  }
  stream.finishSubscribers.add(sink);
  return () => {
    stream.finishSubscribers.delete(sink);
  };
}

export function markRunStreamDetached(stream: RunStream): void {
  stream.detachedAt = Date.now();
}

/**
 * Baca potongan langkah: langkah dengan `seq > fromSeq`. Bila klien meminta seq
 * yang sudah dibuang, hasilnya tetap dikirim dari awal buffer dengan
 * `truncated: true` (pola ring buffer).
 */
export function readRunSteps(
  stream: RunStream,
  options: RunStepReadOptions = {},
): RunStepReadResult {
  const raw = options.fromSeq;
  const from = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  let steps = stream.steps.filter((event) => event.seq > from);
  let truncated = false;
  if (steps.length > 0 && steps[0].seq > from + 1) truncated = true;
  const tail = options.tailSteps;
  if (tail !== undefined && Number.isFinite(tail) && steps.length > Math.max(1, Math.floor(tail))) {
    steps = steps.slice(steps.length - Math.max(1, Math.floor(tail)));
    truncated = true;
  }
  return {
    steps,
    lastSeq: stream.seq,
    truncated,
    dropped: stream.dropped,
  };
}

/** Tandai run selesai: simpan hasil akhir lalu beri tahu subscriber. */
export function finishRunStream(run: Run, result: ChatResponse): void {
  const stream = ensureRunStream(run);
  if (stream.finished) return;
  stream.finished = true;
  stream.result = result;
  stream.finishedAt = Date.now();
  stream.lastActivityAt = stream.finishedAt;
  for (const sink of [...stream.finishSubscribers]) {
    try {
      sink(stream);
    } catch {
      stream.finishSubscribers.delete(sink);
    }
  }
  stream.finishSubscribers.clear();
}

/** Pindahkan stream run yang sudah dihapus dari memory ke arsip sementara. */
export function archiveRunStream(stream: RunStream): void {
  archived.set(stream.runId, { stream, archivedAt: Date.now() });
  stream.subscribers.clear();
  stream.finishSubscribers.clear();
}

export function getArchivedRunStream(runId: string): RunStream | undefined {
  pruneArchivedStreams();
  return archived.get(runId.trim())?.stream;
}

export function pruneArchivedStreams(now = Date.now()): void {
  for (const [runId, entry] of archived) {
    if (now - entry.archivedAt > ARCHIVED_RUN_TTL_MS) archived.delete(runId);
  }
}

/** Hanya untuk test: jumlah stream yang diarsipkan. */
export function archivedRunStreamCount(): number {
  return archived.size;
}

/** Hanya untuk test: bersihkan arsip. */
export function clearArchivedRunStreams(): void {
  archived.clear();
}

export function snapshotOf(stream: RunStream, options: RunStepReadOptions = {}) {
  const read = readRunSteps(stream, options);
  return {
    runId: stream.runId,
    projectId: stream.projectId,
    sessionId: stream.sessionId,
    lastSeq: read.lastSeq,
    dropped: read.dropped,
    truncated: read.truncated,
    subscribers: stream.subscribers.size,
    finished: stream.finished,
    finishedAt: stream.finishedAt ?? null,
    lastActivityAt: stream.lastActivityAt,
    steps: read.steps,
    ...(stream.finished && stream.result ? { result: stream.result } : {}),
  };
}
