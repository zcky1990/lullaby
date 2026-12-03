/**
 * Preview HTML di dalam tab (PREVIEW-04).
 *
 * Memakai `<iframe>` ke route server `/preview/<projectId>/<path>` sehingga
 * aset relatif (`./style.css`, `../img/a.png`) ikut termuat — Monaco tidak bisa
 * melakukan itu karena ia hanya menampilkan teks hasil `GET .../files/content`.
 *
 * Keamanan: lihat `@/lib/preview-url#previewSandbox`. Dokumen preview berjalan
 * di origin opaque (tanpa `allow-same-origin`), jadi tidak bisa membaca cookie
 * `app_token` maupun menyentuh DOM aplikasi. `<script>` hanya aktif bila
 * preferensi `html_preview_scripts` dinyalakan.
 *
 * Perf (PERF-4/7/9): komponen ini di-lazy oleh `App.tsx`; iframe hanya di-mount
 * saat tab aktif, dan `key` dipakai supaya tombol Refresh melakukan remount
 * tanpa reload aplikasi.
 */
import { useMemo, useState } from "react";
import { Code2, Globe, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n";
import {
  previewSandbox,
  previewUrl,
  readHtmlPreviewScripts,
} from "@/lib/preview-url";

export interface HtmlPreviewTabProps {
  projectId: string | null;
  /** Path relatif di dalam workspace project. */
  path: string;
  /** Kembali ke tampilan source (Monaco). */
  onToggleSource: () => void;
  /** Override preferensi script (dipakai setting Global Settings). */
  scriptsAllowed?: boolean;
}

export function HtmlPreviewTab({
  projectId,
  path,
  onToggleSource,
  scriptsAllowed,
}: HtmlPreviewTabProps) {
  const { t } = useI18n();
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const scripts = scriptsAllowed ?? readHtmlPreviewScripts();
  const src = useMemo(
    () => (projectId ? previewUrl(projectId, path) : ""),
    [projectId, path],
  );
  const sandbox = useMemo(() => previewSandbox({ scripts }), [scripts]);

  const refresh = () => {
    setLoaded(false);
    setRevision((value) => value + 1);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-xs text-muted-foreground">{path}</span>
          {scripts ? null : (
            <Badge
              variant="outline"
              className="shrink-0 px-1.5 py-0 text-[10px]"
              title={t("preview.scriptsOff")}
            >
              {t("preview.scriptsOffBadge")}
            </Badge>
          )}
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

      <div className="relative min-h-0 flex-1 bg-white">
        {!src
          ? (
            <p className="p-6 text-xs text-muted-foreground">
              {t("preview.needProject")}
            </p>
          )
          : (
            <>
              {loaded ? null : (
                <Skeleton className="absolute inset-0 h-full w-full rounded-none" />
              )}
              <iframe
                key={`${path}:${revision}`}
                src={src}
                title={t("preview.frameTitle", { path })}
                sandbox={sandbox}
                referrerPolicy="no-referrer"
                className="h-full w-full border-0 bg-white"
                onLoad={() => setLoaded(true)}
              />
            </>
          )}
      </div>
    </div>
  );
}

export default HtmlPreviewTab;
