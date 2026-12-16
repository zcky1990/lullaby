/**
 * Hook reattach run chat (BG-1 / LOCAL-09DE4B tugas 1).
 *
 * Setelah webview reload (F5 / devtools / remount) atau window dipulihkan dari
 * background, `POST /chat` milik UI sudah tidak ada — tetapi run-nya masih
 * jalan di server dan langkahnya tersimpan di ring buffer run
 * (`src/server/chat/run-stream.ts`). Hook ini:
 *
 * 1. `GET /api/projects/:id/chat/runs` → cari run `running` (session aktif, atau
 *    run terbaru milik project bila sesi belum dipilih setelah reload),
 * 2. buka `GET …/chat/runs/:runId/stream?fromSeq=0` dan umpan setiap frame
 *    `step` ke `mergeStep` (buffer per frame yang sudah ada di `ChatSidebar`),
 * 3. saat frame `end`: laporkan hasil akhir ke pemanggil untuk `resetSteps()`
 *    + memuat ulang transkrip sesi,
 * 4. batalkan koneksi saat unmount / ganti project / panel disembunyikan.
 *
 * Selama stream lokal `POST /chat` masih aktif (`enabled: false`) hook tidak
 * menempel supaya transkrip tidak diproses dua kali.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatResponse, ChatStep } from "@/lib/api";
import { cancelChatRun, listChatRuns, streamChatRun } from "@/lib/chat-run-api";
import { pickRunningRun } from "@/lib/chat-run-stream";

export interface ChatRunAttachment {
  runId: string;
  sessionId: string;
  /** Jumlah langkah yang diterima sejak menempel (banner "· N langkah"). */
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
  cancel: () => Promise<void>;
} {
  const { projectId, sessionId, enabled } = options;
  const [attached, setAttached] = useState<ChatRunAttachment | null>(null);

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
        if (!run) return;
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
      setAttached(null);
    };
  }, [enabled, projectId, sessionId]);

  const cancel = useCallback(async () => {
    const current = attachedRef.current;
    if (!current) return;
    try {
      await cancelChatRun(current.projectId, current.runId);
    } catch {
      // biarkan stream yang menutup sendiri saat run benar-benar berhenti
    }
  }, []);

  return { attached, cancel };
}
