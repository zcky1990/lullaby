/**
 * Banner "run masih berjalan di background" (BG-1 / LOCAL-09DE4B tugas 1) dan
 * "run bisa dilanjutkan" (BG-6 / LOCAL-487C4B).
 *
 * `ChatSidebar` hanya meneruskan `mergeStep` / handler selesai; seluruh logika
 * menempel ke stream run ada di `useChatRunStream`, jadi komponen ini juga yang
 * memiliki tombol **Cancel** (`POST …/chat/runs/:runId/cancel`), **Quit anyway**
 * (`POST /quit?force=1`), dan **Lanjutkan run** (`POST …/chat/runs/:runId/resume`).
 *
 * Komponen ini juga menjadi host tombol **Kelola sesi** (`ChatSessionsManager`)
 * supaya dialog hapus-banyak-sesi punya tempat di footer composer tanpa harus
 * menyunting `ChatSidebar.tsx` (berkasnya ±62 KB). Tombol itu selalu tampil,
 * terlepas dari ada/tidaknya run background.
 */
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChatSessionsManager } from "@/components/chat/ChatSessionsManager";
import type { ChatResponse, ChatStep } from "@/lib/api";
import { quitAppNow } from "@/lib/chat-run-api";
import { useI18n } from "@/lib/i18n";
import { useChatRunStream } from "@/lib/useChatRunStream";

interface Props {
  projectId: string | null;
  sessionId: string | null;
  /** false = panel chat tersembunyi, atau stream `POST /chat` lokal aktif. */
  enabled: boolean;
  onStep: (step: ChatStep) => void;
  onAttachSession: (sessionId: string) => void;
  onEnd: (result: ChatResponse | null) => void;
}

export function ChatBackgroundRunBanner({
  projectId,
  sessionId,
  enabled,
  onStep,
  onAttachSession,
  onEnd,
}: Props) {
  const { t } = useI18n();
  const { attached, resumable, cancel, resume } = useChatRunStream({
    projectId,
    sessionId,
    enabled,
    onStep,
    onAttachSession,
    onEnd,
  });
  const [resuming, setResuming] = useState(false);

  const handleResume = useCallback(async () => {
    if (resuming) return;
    setResuming(true);
    try {
      await resume();
    } finally {
      setResuming(false);
    }
  }, [resume, resuming]);

  const banner = attached
    ? (
      <div className="flex flex-col gap-1.5 rounded-md border border-primary/30 bg-primary/5 p-3">
        <p className="text-xs font-medium">
          {t("chat.backgroundRun.title", { count: attached.steps })}
        </p>
        <p className="text-xs text-muted-foreground">{t("chat.backgroundRun.hint")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => void cancel()}
          >
            {t("chat.backgroundRun.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => void quitAppNow()}
          >
            {t("chat.backgroundRun.quitAnyway")}
          </Button>
        </div>
      </div>
    )
    : resumable
    ? (
      <div className="flex flex-col gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
        <p className="text-xs font-medium">
          {t("chat.backgroundRun.resumableTitle", { count: resumable.steps })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("chat.backgroundRun.resumableHint")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={resuming}
            onClick={() => void handleResume()}
          >
            {resuming
              ? t("chat.backgroundRun.resuming")
              : t("chat.backgroundRun.resume")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            disabled={resuming}
            onClick={() => void quitAppNow()}
          >
            {t("chat.backgroundRun.quitAnyway")}
          </Button>
        </div>
      </div>
    )
    : null;

  return (
    <>
      <ChatSessionsManager
        projectId={projectId}
        currentSessionId={sessionId}
        disabled={!enabled}
      />
      {banner}
    </>
  );
}
