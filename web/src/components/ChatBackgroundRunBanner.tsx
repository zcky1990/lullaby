/**
 * Banner "run masih berjalan di background" (BG-1 / LOCAL-09DE4B tugas 1).
 *
 * `ChatSidebar` hanya meneruskan `mergeStep` / handler selesai; seluruh logika
 * menempel ke stream run ada di `useChatRunStream`, jadi komponen ini juga yang
 * memiliki tombol **Cancel** (`POST …/chat/runs/:runId/cancel`) dan **Quit
 * anyway** (`POST /quit?force=1`).
 */
import { Button } from "@/components/ui/button";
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
  const { attached, cancel } = useChatRunStream({
    projectId,
    sessionId,
    enabled,
    onStep,
    onAttachSession,
    onEnd,
  });

  if (!attached) return null;

  return (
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
  );
}
