import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { GitDiffView, type GitHunkAction } from "@/components/git/GitDiffView";
import { api } from "@/lib/api";
import { hunkLabel, parseUnifiedDiff } from "@/lib/git-hunks";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// VSX-8 (LOCAL-EC43A3): diff editor Monaco (dua kolom + syntax highlight).
// Dimuat lewat `lazy()` supaya implementasi `@monaco-editor/react` tetap di
// chunk terpisah — dan `MonacoDiffEditor` sendiri sudah ada di chunk
// `MonacoViewer`, jadi tidak ada byte baru di chunk utama.
const MonacoDiffEditor = lazy(() => import("@/components/MonacoDiffEditor"));

export interface GitDiffPaneProps {
  projectId: string | null;
  /** File terpilih di daftar kiri. */
  selected: { path: string; staged: boolean } | null;
  /** Patch unified diff (konteks 3 baris) untuk aksi hunk. */
  diff: string;
  actions: GitHunkAction[];
  busyHunk?: number | null;
}

type SidesState =
  | { status: "idle" | "loading" | "unavailable" }
  | { status: "ready"; original: string; modified: string };

/**
 * Area diff tab Git: diff **dua kolom** Monaco bila isi kedua sisi tersedia,
 * kalau tidak (binary, file terlalu besar, Monaco gagal dimuat) jatuh ke
 * `GitDiffView` — render patch teks yang sudah ada, lengkap dengan tombol hunk.
 *
 * Aksi hunk (`apply-patch` / `discard`) tetap tersedia di mode Monaco lewat
 * baris chip hunk di atas editor.
 */
export function GitDiffPane({
  projectId,
  selected,
  diff,
  actions,
  busyHunk = null,
}: GitDiffPaneProps) {
  const { t } = useI18n();
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const [sides, setSides] = useState<SidesState>({ status: "idle" });
  const [monacoFailed, setMonacoFailed] = useState(false);

  const path = selected?.path ?? "";
  const staged = selected?.staged ?? false;

  // Isi kedua sisi diambil ulang saat file berganti **dan** setelah diff
  // berubah (aksi hunk memuat ulang patch) supaya diff editor ikut segar.
  useEffect(() => {
    if (!projectId || !path) {
      setSides({ status: "idle" });
      return;
    }
    let cancelled = false;
    setSides({ status: "loading" });
    api
      .gitFileView(projectId, path, staged)
      .then((res) => {
        if (cancelled) return;
        if (res.binary || res.truncated || res.original === res.modified) {
          setSides({ status: "unavailable" });
          return;
        }
        setSides({ status: "ready", original: res.original, modified: res.modified });
      })
      .catch(() => {
        if (!cancelled) setSides({ status: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, path, staged, diff]);

  const showSplit = sides.status === "ready" && !monacoFailed;
  const showHunkBar = showSplit && actions.length > 0 && parsed.hunks.length > 0;

  const fallback = <GitDiffView diff={diff} actions={actions} busyHunk={busyHunk} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {showHunkBar ? (
        <div
          className="flex h-7 shrink-0 items-center gap-1 overflow-x-auto border-b bg-muted/20 px-2"
          aria-label={t("git.tab.hunkActionsAria")}
        >
          <span className="shrink-0 text-[10px] tracking-wide text-muted-foreground uppercase">
            {t("git.tab.hunks")}
          </span>
          {parsed.hunks.map((hunk) => (
            <div
              key={hunk.index}
              className="flex shrink-0 items-center gap-0.5 rounded border border-border/60 bg-background/60 pr-1 pl-1.5"
            >
              <span className="font-mono text-[10px] text-muted-foreground">
                {hunkLabel(hunk)}
              </span>
              {actions.map((action) => (
                <Button
                  key={action.label}
                  size="sm"
                  variant="ghost"
                  className={cn(
                    "h-5 px-1 text-[10px]",
                    action.variant === "destructive" && "text-destructive",
                  )}
                  disabled={busyHunk === hunk.index}
                  onClick={() => action.run(hunk.index)}
                  title={action.label}
                  aria-label={`${action.label} ${hunk.header}`}
                >
                  {busyHunk === hunk.index ? <Spinner /> : action.icon}
                  {action.label}
                </Button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto">
        {showSplit ? (
          <DiffEditorBoundary fallback={fallback} onError={() => setMonacoFailed(true)}>
            <Suspense
              fallback={
                <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                  <Spinner />
                  {t("git.tab.diffEditorLoading")}
                </div>
              }
            >
              <MonacoDiffEditor
                path={path}
                original={sides.original}
                modified={sides.modified}
              />
            </Suspense>
          </DiffEditorBoundary>
        ) : (
          fallback
        )}
      </div>
    </div>
  );
}

/**
 * Jaring pengaman: bila chunk diff editor gagal diunduh (offline, build rusak)
 * atau Monaco melempar saat mount, tampilkan patch teks — bukan layar kosong.
 */
class DiffEditorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error("Monaco diff editor gagal dimuat:", error);
    this.props.onError?.();
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default GitDiffPane;
