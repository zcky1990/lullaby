/**
 * Preview generik di dalam tab (PREVIEW-09).
 *
 * Melanjutkan `HtmlPreviewTab` (PREVIEW-04) ke semua jenis yang bisa
 * dipratinjau route `/preview/<projectId>/<path>`:
 *
 * | Jenis | Tampilan | Alasan |
 * | --- | --- | --- |
 * | `html` | `HtmlPreviewTab` (iframe ber-sandbox) | butuh CSS/aset relatif |
 * | `svg` / gambar | `<img>` | tidak mengeksekusi script, aman tanpa sandbox |
 * | `pdf` | kartu + tombol buka tab baru | viewer PDF browser menolak iframe ber-sandbox |
 *
 * Komponen ini tetap **lazy** di `App.tsx` (PERF-9): tidak ada byte preview di
 * chunk utama untuk pengguna yang tidak membuka preview.
 *
 * Keamanan tetap sama seperti `HtmlPreviewTab`: `allow-same-origin` tidak
 * pernah diberikan (`@/lib/preview-url#previewSandbox`), dan iframe hanya
 * di-mount saat tab aktif.
 */
import { useMemo, useState } from "react";
import { Code2, ExternalLink, FileText, RefreshCw } from "lucide-react";
import { HtmlPreviewTab } from "@/components/HtmlPreviewTab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n";
import { previewKindForPath, previewUrl } from "@/lib/preview-url";

export interface FilePreviewTabProps {
  projectId: string | null;
  /** Path relatif di dalam workspace project. */
  path: string;
  /** Buka file sebagai source (Monaco) di tab `file`. */
  onToggleSource: () => void;
  /** Override preferensi script untuk preview HTML. */
  scriptsAllowed?: boolean;
}

export function FilePreviewTab({
  projectId,
  path,
  onToggleSource,
  scriptsAllowed,
}: FilePreviewTabProps) {
  const kind = previewKindForPath(path);
  // HTML punya header + sandbox sendiri (iframe); jangan diduplikasi di sini.
  if (kind === "html") {
    return (
      <HtmlPreviewTab
        projectId={projectId}
        path={path}
        onToggleSource={onToggleSource}
        scriptsAllowed={scriptsAllowed}
      />
    );
  }
  return (
    <StaticPreviewTab
      projectId={projectId}
      path={path}
      kind={kind}
      onToggleSource={onToggleSource}
    />
  );
}

interface StaticPreviewTabProps {
  projectId: string | null;
  path: string;
  kind: ReturnType<typeof previewKindForPath>;
  onToggleSource: () => void;
}

/**
 * Gambar/SVG/PDF: header yang sama dengan preview HTML, tanpa preferensi
 * script (tidak ada dokumen yang bisa menjalankan JavaScript di jalur ini).
 */
function StaticPreviewTab({
  projectId,
  path,
  kind,
  onToggleSource,
}: StaticPreviewTabProps) {
  const { t } = useI18n();
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const src = useMemo(
    () => (projectId ? previewUrl(projectId, path) : ""),
    [projectId, path],
  );

  const refresh = () => {
    setLoaded(false);
    setFailed(false);
    setRevision((value) => value + 1);
  };

  const isImage = kind === "image" || kind === "svg";
  const badge = kind === "pdf" ? "PDF" : isImage ? "IMG" : "?";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-xs text-muted-foreground">
            {path}
          </span>
          <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">
            {badge}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs"
            onClick={refresh}
            title={t("preview.refresh")}
          >
            <RefreshCw />
            {t("preview.refresh")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs"
            onClick={onToggleSource}
            title={t("preview.source")}
          >
            <Code2 />
            {t("preview.source")}
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/30 p-4">
        {!src
          ? (
            <p className="p-6 text-xs text-muted-foreground">
              {t("preview.needProject")}
            </p>
          )
          : failed
          ? (
            <p className="p-6 text-xs text-destructive">
              {t("preview.loadFailed", { path })}
            </p>
          )
          : isImage
          ? (
            <>
              {loaded ? null : (
                <Skeleton className="absolute inset-0 h-full w-full rounded-none" />
              )}
              <img
                key={`${path}:${revision}`}
                src={src}
                alt={t("preview.frameTitle", { path })}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain"
                onLoad={() => setLoaded(true)}
                onError={() => setFailed(true)}
              />
            </>
          )
          : kind === "pdf"
          ? (
            <div className="flex max-w-sm flex-col items-start gap-3 rounded-lg border bg-background p-4">
              <div className="flex items-center gap-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{path}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("preview.pdfHint")}
              </p>
              <Button size="sm" variant="outline" asChild className="h-7 gap-1 text-xs">
                <a href={src} target="_blank" rel="noreferrer noopener">
                  <ExternalLink />
                  {t("preview.openInNewTab")}
                </a>
              </Button>
            </div>
          )
          : (
            <p className="p-6 text-xs text-muted-foreground">
              {t("preview.unsupported")}
            </p>
          )}
      </div>
    </div>
  );
}

export default FilePreviewTab;
