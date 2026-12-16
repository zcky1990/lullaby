import { useEffect, useMemo, useState } from "react";
import { CaseSensitive, File, Regex, Replace, ReplaceAll } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useDirtyPaths } from "@/hooks/useDirtyPaths";
import { api, type WorkspaceFindMatch, type WorkspaceFindResponse } from "@/lib/api";
import { isDirtyPath } from "@/lib/dirty-paths";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  projectId: string | null;
  onOpenFile: (path: string, line: number) => void;
}

function groupMatches(matches: WorkspaceFindMatch[]): Array<{
  path: string;
  matches: WorkspaceFindMatch[];
}> {
  const groups = new Map<string, WorkspaceFindMatch[]>();
  for (const match of matches) {
    const list = groups.get(match.path);
    if (list) list.push(match);
    else groups.set(match.path, [match]);
  }
  return [...groups.entries()].map(([path, items]) => ({ path, matches: items }));
}

export function FindTab({ projectId, onOpenFile }: Props) {
  const { t } = useI18n();
  const dirtyPaths = useDirtyPaths();
  const [query, setQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState<WorkspaceFindResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [replacing, setReplacing] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [replaceError, setReplaceError] = useState<string | undefined>();
  // Dinaikkan setelah replace supaya pencarian dijalankan ulang (hasil ter-refresh).
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const raw = query.trim();
    if (!projectId || raw.length === 0) {
      setResult(null);
      setLoading(false);
      setError(undefined);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    const timer = setTimeout(() => {
      api
        .findInFiles(projectId, raw, { caseSensitive, regex })
        .then((res) => {
          if (cancelled) return;
          setResult(res);
          setError(res.error);
        })
        .catch((e) => {
          if (!cancelled) {
            setResult(null);
            setError((e as Error).message);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [projectId, query, caseSensitive, regex, refreshKey]);

  const groups = useMemo(() => groupMatches(result?.matches ?? []), [result]);
  const total = result?.matches.length ?? 0;
  const candidatePaths = useMemo(() => groups.map((group) => group.path), [groups]);
  const cleanCandidates = useMemo(
    () => candidatePaths.filter((path) => !isDirtyPath(dirtyPaths, path)),
    [candidatePaths, dirtyPaths],
  );

  async function runReplace(scope?: string[], scopeMatches?: number) {
    const raw = query.trim();
    if (!projectId || !raw || replacing) return;
    const targets = scope ?? candidatePaths;
    // File yang sedang dirty di tab tidak boleh ditimpa (edit user dilindungi).
    const skip = targets.filter((path) => isDirtyPath(dirtyPaths, path));
    const effective = targets.filter((path) => !skip.includes(path));
    if (effective.length === 0) return;

    const approx = scope ? scopeMatches ?? 0 : total;
    const confirmed = globalThis.confirm(
      scope
        ? t("explorer.find.replaceFileConfirm", { path: scope[0], count: approx })
        : t("explorer.find.replaceAllConfirm", { files: effective.length, count: approx }),
    );
    if (!confirmed) return;

    setReplacing(true);
    setError(undefined);
    setNotice(undefined);
    setReplaceError(undefined);
    try {
      const res = await api.replaceInFiles(projectId, {
        q: raw,
        replace: replaceValue,
        case: caseSensitive,
        regex,
        paths: scope,
        skip,
      });
      if (res.error) {
        setReplaceError(res.error);
        return;
      }
      const parts = [
        scope
          ? t("explorer.find.replaceDoneFile", { count: res.total, path: scope[0] })
          : t("explorer.find.replaceDone", { count: res.total, files: res.files.length }),
      ];
      if (res.skipped.length > 0) {
        parts.push(t("explorer.find.replaceSkipped", { count: res.skipped.length }));
      }
      setNotice(parts.join(" · "));
      setRefreshKey((value) => value + 1);
    } catch (e) {
      setReplaceError((e as Error).message || t("explorer.find.replaceFailed"));
    } finally {
      setReplacing(false);
    }
  }

  const canReplaceAll = Boolean(projectId) && query.trim().length > 0 &&
    cleanCandidates.length > 0 && !replacing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={t("explorer.find.title")} count={result?.matches.length} />
      <div className="flex flex-col gap-2 border-b px-3 py-2">
        <div className="relative">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("explorer.find.placeholder")}
            className="h-8 pr-16"
            aria-label={t("explorer.find.searchAria")}
            autoFocus
          />
          <div className="absolute inset-y-0 right-1 flex items-center gap-0.5">
            <Button
              size="icon"
              variant={caseSensitive ? "secondary" : "ghost"}
              className="size-6 rounded-sm"
              onClick={() => setCaseSensitive((value) => !value)}
              aria-label={t("explorer.find.matchCase")}
              title={t("explorer.find.matchCase")}
            >
              <CaseSensitive className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant={regex ? "secondary" : "ghost"}
              className="size-6 rounded-sm"
              onClick={() => setRegex((value) => !value)}
              aria-label={t("explorer.find.regex")}
              title={t("explorer.find.regex")}
            >
              <Regex className="size-3.5" />
            </Button>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Input
            value={replaceValue}
            onChange={(event) => setReplaceValue(event.target.value)}
            placeholder={t("explorer.find.replacePlaceholder")}
            className="h-8"
            aria-label={t("explorer.find.replaceAria")}
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-8 shrink-0 gap-1"
            disabled={!canReplaceAll}
            onClick={() => void runReplace()}
          >
            {replacing
              ? <Spinner className="size-3.5" />
              : <ReplaceAll className="size-3.5" />}
            <span className="text-xs">
              {replacing ? t("explorer.find.replacing") : t("explorer.find.replaceAll")}
            </span>
          </Button>
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {loading
              ? t("explorer.find.searching")
              : result
              ? t("explorer.find.results", {
                count: total,
                files: groups.length,
                scanned: result.scanned,
              })
              : t("explorer.find.idleHint")}
            {result?.truncated ? t("explorer.find.truncatedSuffix") : ""}
          </span>
          {loading ? <Spinner className="size-3.5" /> : null}
        </div>
        {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
        {replaceError ? <p className="text-xs text-destructive">{replaceError}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {!projectId ? (
          <p className="p-3 text-xs text-muted-foreground">{t("explorer.find.noProject")}</p>
        ) : error ? (
          <p className="p-3 text-xs text-destructive">{error}</p>
        ) : !result ? (
          <p className="p-3 text-xs text-muted-foreground">
            {t("explorer.find.emptyPrompt")}
          </p>
        ) : total === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">{t("explorer.find.noResults")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map((group) => {
              const groupDirty = isDirtyPath(dirtyPaths, group.path);
              return (
                <div key={group.path} className="flex flex-col">
                  <div className="flex items-center gap-2 px-2 py-1 text-xs font-medium">
                    <File className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{group.path}</span>
                    <span className="shrink-0 text-muted-foreground">
                      ({group.matches.length})
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-5 shrink-0 rounded-sm"
                      disabled={groupDirty || replacing}
                      onClick={() => void runReplace([group.path], group.matches.length)}
                      aria-label={t("explorer.find.replaceFileAria", { path: group.path })}
                      title={groupDirty
                        ? t("explorer.find.replaceDirtyHint")
                        : t("explorer.find.replaceFile")}
                    >
                      <Replace className="size-3" />
                    </Button>
                  </div>
                  {group.matches.map((match) => (
                    <button
                      key={`${match.path}:${match.line}:${match.column}`}
                      type="button"
                      onClick={() => onOpenFile(match.path, match.line)}
                      className={cn(
                        "flex items-start gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent",
                      )}
                    >
                      <span className="mt-0.5 w-10 shrink-0 text-right font-mono text-muted-foreground">
                        {match.line}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono">{match.preview}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
