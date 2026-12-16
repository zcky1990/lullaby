/**
 * Hook reattach run chat (BG-1 / LOCAL-09DE4B tugas 1) + resume run `resumable`
 * (BG-6).
 *
 * Setelah webview reload (F5 / devtools / remount) atau window dipulihkan dari
 * background, `POST /chat` milik UI sudah tidak ada — tetapi run-nya masih
 * jalan di server dan langkahnya tersimpan di ring buffer run
 * (`src/server/chat/run-stream.ts`). Hook ini:
 *
 * 1. `GET /api/projects/:id/chat/runs` → cari run `running` (session aktif, atau
 *    run terbaru milik project bila sesi belum dipilih setelah reload),
 * 2. bila tidak ada run `running` tetapi ada run `resumable` (BG-6: proses mati
 *    / app ditutup di tengah run) → kembalikan state `resumable` **tanpa**
 *    menempel ke stream, supaya banner bisa menawarkan tombol "Lanjutkan run",
 * 3. buka `GET …/chat/runs/:runId/stream?fromSeq=0` dan umpan setiap frame
 *    `step` ke `mergeStep` (buffer per frame yang sudah ada di `ChatSidebar`),
 * 4. saat frame `end`: laporkan hasil akhir ke pemanggil untuk `resetSteps()`
 *    + memuat ulang transkrip sesi,
 * 5. batalkan koneksi saat unmount / ganti project / panel disembunyikan.
 *
 * Selama stream lokal `POST /chat` masih aktif (`enabled: false`) hook tidak
 * menempel supaya transkrip tidak diproses dua kali.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatResponse, ChatStep } from "@/lib/api";
import {
  cancelChatRun,
  listChatRuns,
  resumeChatRun,
  streamChatRun,
} from "@/lib/chat-run-api";
import { pickResumableRun, pickRunningRun } from "@/lib/chat-run-stream";

export interface ChatRunAttachment {
  runId: string;
  sessionId: string;
  /** Jumlah langkah yang diterima sejak menempel (banner "· N langkah"). */
  steps: number;
}

/** BG-6: run yang berhenti di tengah jalan dan bisa dilanjutkan. */
export interface ChatRunResumable {
  runId: string;
  sessionId: string;
  /** Jumlah langkah yang tersimpan di journal (dipakai banner). */
  steps: number;
}

export interface UseChatRunStreamOptions {
  projectId: string | null;
  sessionId: string | null;
  /** false = panel tersembunyi, atau stream `POST /chat` lokal sedang aktif. */
  enabled: boolean;
  onStep: (step: ChatStep) => void;
  /** Session milik run yang ditempeli (agar banner + transkrip memakai sesi itu). */
  onAttachSession?: (sessionId: string) => void;
  /** Run selesai: pemanggil melakukan `resetSteps()` + memuat ulang transkrip. */
  onEnd: (result: ChatResponse | null) => void;
}

export function useChatRunStream(options: UseChatRunStreamOptions): {
  attached: ChatRunAttachment | null;
  resumable: ChatRunResumable | null;
  cancel: () => Promise<void>;
  resume: () => Promise<void>;
} {
  const { projectId, sessionId, enabled } = options;
  const [attached, setAttached] = useState<ChatRunAttachment | null>(null);
  const [resumable, setResumable] = useState<ChatRunResumable | null>(null);
  /**
   * Dinaikkan setelah `resume()` sukses supaya effect mencari run `running`
   * sekali lagi dan menempel ke stream-nya (tanpa loop: hanya berubah saat
   * tombol "Lanjutkan run" ditekan).
   */
  const [refreshToken, setRefreshToken] = useState(0);

  // Callback disimpan di ref supaya perubahan closure tidak memicu re-attach.
  const onStepRef = useRef(options.onStep);
  onStepRef.current = options.onStep;
  const onEndRef = useRef(options.onEnd);
  onEndRef.current = options.onEnd;
  const onAttachSessionRef = useRef(options.onAttachSession);
  onAttachSessionRef.current = options.onAttachSession;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const attachedRef = useRef<{ projectId: string; runId: string } | null>(null);
  const resumableRef = useRef<{ projectId: string; runId: string } | null>(null);

  useEffect(() => {
    if (!enabled || !projectId) return;
    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      let runId: string | null = null;
      try {
        const runs = await listChatRuns(projectId);
        if (cancelled) return;
        const run = pickRunningRun(runs, sessionIdRef.current);
        if (!run) {
          // BG-6: tidak ada run berjalan, tapi mungkin ada run yang berhenti di
          // tengah jalan dan bisa dilanjutkan. Tidak menempel ke stream.
          const stopped = pickResumableRun(runs, sessionIdRef.current);
          if (stopped) {
            resumableRef.current = { projectId, runId: stopped.runId };
            setResumable({
              runId: stopped.runId,
              sessionId: stopped.sessionId,
              steps: Math.max(0, stopped.lastSeq),
            });
            onAttachSessionRef.current?.(stopped.sessionId);
          } else {
            resumableRef.current = null;
            setResumable(null);
          }
          return;
        }
        resumableRef.current = null;
        setResumable(null);
        runId = run.runId;
        attachedRef.current = { projectId, runId };
        setAttached({ runId, sessionId: run.sessionId, steps: 0 });
        onAttachSessionRef.current?.(run.sessionId);

        await streamChatRun(projectId, runId, {
          fromSeq: 0,
          signal: controller.signal,
          onStep: (step) => {
            if (cancelled) return;
            setAttached((current) =>
              current ? { ...current, steps: current.steps + 1 } : current
            );
            onStepRef.current(step);
          },
          onEnd: (result) => {
            if (cancelled) return;
            attachedRef.current = null;
            setAttached(null);
            onEndRef.current(result);
          },
        });
      } catch {
        // Run selesai/dibatalkan atau project berganti: tidak ada yang perlu
        // ditampilkan (stream lokal `send()` tetap jadi jalur utama).
      } finally {
        if (!cancelled && runId && attachedRef.current?.runId === runId) {
          attachedRef.current = null;
          setAttached(null);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      attachedRef.current = null;
      resumableRef.current = null;
      setAttached(null);
      setResumable(null);
    };
  }, [enabled, projectId, sessionId, refreshToken]);

  const cancel = useCallback(async () => {
    const current = attachedRef.current;
    if (!current) return;
    try {
      await cancelChatRun(current.projectId, current.runId);
    } catch {
      // biarkan stream yang menutup sendiri saat run benar-benar berhenti
    }
  }, []);

  /**
   * BG-6: lanjutkan run `resumable` lewat `POST …/chat/runs/:runId/resume`.
   *
   * Endpoint-nya mengembalikan `ChatResponse` final (run selesai dulu baru
   * menjawab), jadi langkah-langkahnya diambil lewat jalur yang sama dengan run
   * biasa: `refreshToken` dinaikkan setelah run terdaftar di server sehingga
   * effect di atas menempel ke `…/chat/runs/:runId/stream` dan `onEnd` datang
   * dari stream. Hasil POST hanya dipakai bila UI tidak sempat menempel (run
   * selesai sangat cepat). State `resumable` selalu dibersihkan, termasuk saat
   * gagal (mis. 404 `run_not_found`).
   */
  const resume = useCallback(async () => {
    const pending = resumableRef.current;
    if (!pending) return;
    resumableRef.current = null;
    setResumable(null);
    const settled = resumeChatRun(pending.projectId, pending.runId).catch(() => null);
    // Beri server satu tick untuk mendaftarkan run (`setRun` terjadi sebelum
    // panggilan model pertama) sebelum effect mencari run `running`.
    await new Promise((resolve) => setTimeout(resolve, 300));
    setRefreshToken((value) => value + 1);
    const result = await settled;
    if (result && !attachedRef.current) onEndRef.current(result);
  }, []);

  return { attached, resumable, cancel, resume };
}
