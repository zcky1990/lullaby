/**
 * Dialog Import Postman v2.1 (LOCAL-B8800A).
 *
 * - Tempel JSON atau pilih file (`accept=".json"`, bisa lebih dari satu:
 *   collection + environment).
 * - **Pratinjau** menghitung folder/request/env + daftar item unsupported,
 *   tanpa menulis apa pun ke storage. Untuk target "collection baru" pratinjau
 *   memakai endpoint `/api-collections/import` (mode preview) sehingga tidak
 *   lagi membuat collection sementara lalu menghapusnya.
 * - Import ke collection yang sudah ada (`collectionId`) atau collection baru
 *   (dibuat saat Import diklik, **selalu storage lokal** — mode git wajib lewat
 *   Setup wizard).
 *
 * Layout: isi dialog dibatasi `max-h` + scroll; path/error panjang `break-all`
 * supaya tidak menembus tepi dialog.
 */
import { useRef, useState } from "react";
import { AlertTriangle, FileJson, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { apiClientApi, type ApiImportPreviewReport } from "@/lib/api-collections";
import { useI18n } from "@/lib/i18n";

interface Props {
  projectId: string;
  collectionId: string | null;
  onClose: () => void;
  onImported: () => void;
}

export function ApiImportDialog({ projectId, collectionId, onClose, onImported }: Props) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [payloads, setPayloads] = useState<string[]>([]);
  const [preview, setPreview] = useState<ApiImportPreviewReport | null>(null);
  const [newName, setNewName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const previewImport = async () => {
    if (payloads.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      if (collectionId) {
        setPreview(await apiClientApi.previewImport(projectId, collectionId, payloads));
      } else {
        const report = await apiClientApi.previewImportNew(projectId, payloads);
        setPreview(report.preview);
        // Isi nama collection dari Postman selama user belum mengetik sendiri.
        if (!nameTouched && report.suggestedName) setNewName(report.suggestedName);
      }
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (payloads.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      if (collectionId) {
        const imported = await apiClientApi.applyImport(projectId, collectionId, payloads);
        setResult(t("api.import.result", {
          requests: String(imported.requests),
          environments: String(imported.environments),
        }));
      } else {
        const imported = await apiClientApi.applyImportNew(projectId, {
          payloads,
          name: newName.trim() || undefined,
          storage: "local",
        });
        setResult(t("api.import.result", {
          requests: String(imported.requests),
          environments: String(imported.environments),
        }));
      }
      onImported();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const readFiles = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const file of Array.from(files).slice(0, 10)) {
      next.push(await file.text());
    }
    setPayloads((current) => [...current, ...next]);
  };

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("api.import.title")}</DialogTitle>
          <DialogDescription className="break-words">
            {collectionId ? t("api.import.target") : t("api.import.newCollection")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
          {error
            ? (
              <p className="rounded bg-destructive/10 px-2 py-1 text-xs break-words text-destructive">
                {error}
              </p>
            )
            : null}

          {!collectionId
            ? (
              <div className="grid gap-1">
                <Input
                  value={newName}
                  onChange={(event) => {
                    setNameTouched(true);
                    setNewName(event.target.value);
                  }}
                  placeholder={t("api.import.newCollection")}
                  className="h-8 text-xs"
                />
                <p className="text-[10px] break-words text-muted-foreground">
                  {t("api.import.localHint")}
                </p>
              </div>
            )
            : null}

          <textarea
            value={payloads.join("\n")}
            onChange={(event) => setPayloads(event.target.value ? [event.target.value] : [])}
            placeholder={t("api.import.paste")}
            className="h-32 max-h-64 w-full resize-y rounded border border-border/60 bg-transparent p-2 font-mono text-[11px] outline-none focus:ring-1 focus:ring-ring"
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              multiple
              className="hidden"
              onChange={(event) => void readFiles(event.target.files)}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => fileRef.current?.click()}
            >
              <FileJson className="mr-1 size-3" />
              {t("api.import.chooseFile")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="h-7 text-[11px]"
              disabled={busy || payloads.length === 0}
              onClick={() => void previewImport()}
            >
              {t("api.import.preview")}
            </Button>
          </div>

          {busy && !preview ? <Skeleton className="h-16 w-full" /> : null}

          {preview
            ? (
              <div className="flex min-w-0 flex-col gap-1 rounded border border-border/60 p-2 text-xs">
                <p className="font-medium break-words">
                  {t("api.import.summary", {
                    requests: String(preview.requestCount),
                    folders: String(preview.folderCount),
                    environments: String(preview.environmentCount),
                  })}
                </p>
                {preview.errors.map((message) => (
                  <p key={message} className="text-[11px] break-words text-destructive">
                    {message}
                  </p>
                ))}
                {preview.unsupported.length > 0
                  ? (
                    <div className="mt-1 min-w-0">
                      <p className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="size-3 shrink-0" />
                        {t("api.import.unsupported")}
                      </p>
                      <ul className="max-h-24 overflow-y-auto pl-4 text-[11px] break-all text-muted-foreground">
                        {preview.unsupported.map((item, index) => (
                          <li key={`${item.path}:${index}`}>{item.path}: {item.reason}</li>
                        ))}
                      </ul>
                    </div>
                  )
                  : null}
              </div>
            )
            : <p className="text-[11px] text-muted-foreground">{t("api.import.nothing")}</p>}

          {result
            ? (
              <p className="rounded bg-emerald-500/10 px-2 py-1 text-xs break-words text-emerald-600 dark:text-emerald-400">
                {result}
              </p>
            )
            : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("api.common.close")}
          </Button>
          <Button
            size="sm"
            disabled={busy || payloads.length === 0 || (!collectionId && !newName.trim())}
            onClick={() => void apply()}
          >
            <Upload className="mr-1 size-3" />
            {t("api.import.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
