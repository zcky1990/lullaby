import { useEffect, useMemo, useState } from "react";
import { Keyboard, RotateCcw, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import {
  chordFromEvent,
  COMMAND_CATEGORIES,
  COMMANDS,
  displayChordString,
  findKeybindingConflicts,
  getCommand,
  type KeybindingConflict,
  normalizeChordString,
  resetAllKeybindingOverrides,
  resetKeybindingOverride,
  resolveCommandChord,
  serializeChord,
  setKeybindingCaptureSuspended,
  setKeybindingOverride,
  useKeybindingOverrides,
} from "@/lib/keybindings";
import { cn } from "@/lib/utils";

/**
 * NEXT-13 (LOCAL-F7E518) — Global Settings → Keybindings.
 *
 * Daftar seluruh command di registry (`lib/keybindings.ts`) beserta chord
 * efektifnya. "Ubah" masuk mode rekam: chord berikutnya disimpan sebagai
 * override di `app_settings.ui_preferences.keybindings`; `Esc` batal dan
 * `Backspace` melepas pintasan (unbind). Konflik dihitung ulang setiap render
 * oleh `findKeybindingConflicts()`.
 *
 * Guard: `web/src/lib/keybindings.test.ts`.
 */
export function KeybindingsSettings() {
  const { t } = useI18n();
  const overrides = useKeybindingOverrides();
  const [query, setQuery] = useState("");
  const [recordingId, setRecordingId] = useState<string | null>(null);

  const conflicts = useMemo(() => findKeybindingConflicts(overrides), [overrides]);
  const conflictsByCommand = useMemo(() => {
    const map = new Map<string, KeybindingConflict[]>();
    for (const conflict of conflicts) {
      for (const id of conflict.commandIds) {
        const list = map.get(id);
        if (list) list.push(conflict);
        else map.set(id, [conflict]);
      }
    }
    return map;
  }, [conflicts]);

  useEffect(() => {
    if (!recordingId) return;
    // Listener global (`installKeybindings`) dipasang lebih dulu di `window`
    // capture dan memanggil `stopImmediatePropagation()`; selagi merekam ia
    // harus diam supaya chord yang sudah terpakai tetap bisa direkam.
    setKeybindingCaptureSuspended(true);
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecordingId(null);
        return;
      }
      if (
        event.key === "Backspace" && !event.metaKey && !event.ctrlKey && !event.shiftKey &&
        !event.altKey
      ) {
        setKeybindingOverride(recordingId, "");
        setRecordingId(null);
        return;
      }
      const chord = chordFromEvent(event);
      if (!chord) return;
      if (!chord.mod && !chord.alt && !chord.shift) return;
      setKeybindingOverride(recordingId, serializeChord(chord));
      setRecordingId(null);
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => {
      window.removeEventListener("keydown", handler, { capture: true });
      setKeybindingCaptureSuspended(false);
    };
  }, [recordingId]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return COMMAND_CATEGORIES.flatMap((category) => {
      const items = COMMANDS.filter((command) => command.category === category).filter(
        (command) => {
          if (!needle) return true;
          const chord = resolveCommandChord(command.id, overrides) ?? "";
          const label = displayChordString(chord) ?? "";
          const haystack = [
            t(command.titleKey),
            chord,
            label,
            command.id,
            ...(command.keywords ?? []),
          ].join(" ").toLowerCase();
          return haystack.includes(needle);
        },
      );
      return items.length ? [{ category, items }] : [];
    });
  }, [overrides, query, t]);

  const hasOverrides = Object.keys(overrides).length > 0;
  const total = rows.reduce((sum, group) => sum + group.items.length, 0);
  const commandTitle = (id: string) => {
    const definition = getCommand(id);
    return definition ? t(definition.titleKey) : id;
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
          <Keyboard className="size-3.5" />
          {t("settings.keybindings.title")}
        </h2>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {t("settings.keybindings.description")}
        </p>
        <Separator />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("settings.keybindings.searchPlaceholder")}
          aria-label={t("settings.keybindings.searchAria")}
          className="h-8 w-64 text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!hasOverrides}
          onClick={() => resetAllKeybindingOverrides()}
          className="gap-1.5 text-xs"
        >
          <RotateCcw className="size-3.5" />
          {t("settings.keybindings.resetAll")}
        </Button>
        <span className="text-xs text-muted-foreground">{t("settings.keybindings.hint")}</span>
      </div>

      {conflicts.length > 0
        ? (
          <div
            data-keybinding-conflicts
            className="flex max-w-2xl flex-col gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs"
          >
            <span className="flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
              <TriangleAlert className="size-3.5" />
              {t("settings.keybindings.conflictsTitle")}
            </span>
            {conflicts.map((conflict) => (
              <span key={conflict.chord} className="text-muted-foreground">
                {t("settings.keybindings.conflictLine", {
                  chord: displayChordString(conflict.chord) ?? conflict.chord,
                  names: conflict.commandIds.map(commandTitle).join(", "),
                })}
              </span>
            ))}
          </div>
        )
        : null}

      {total === 0
        ? <p className="text-xs text-muted-foreground">{t("settings.keybindings.empty")}</p>
        : (
          <div className="flex flex-col gap-6">
            {rows.map((group) => (
              <div key={group.category} className="flex flex-col gap-1">
                <span className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
                  {t(`command.category.${group.category}`)}
                </span>
                {group.items.map((command) => {
                  const chord = resolveCommandChord(command.id, overrides);
                  const label = chord ? displayChordString(chord) ?? chord : null;
                  const changed = Object.prototype.hasOwnProperty.call(overrides, command.id);
                  const defaults = normalizeChordString(command.defaultChord);
                  const defaultLabel = defaults ? displayChordString(defaults) : null;
                  const recording = recordingId === command.id;
                  const conflictNames = (conflictsByCommand.get(command.id) ?? [])
                    .flatMap((conflict) =>
                      conflict.commandIds.filter((id) => id !== command.id)
                    )
                    .map((id) => commandTitle(id));
                  return (
                    <div
                      key={command.id}
                      data-keybinding-row={command.id}
                      className={cn(
                        "flex items-center gap-3 rounded-md border border-transparent px-2 py-1.5 text-xs",
                        recording && "border-primary/40 bg-accent/60",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {t(command.titleKey)}
                        {conflictNames.length > 0
                          ? (
                            <span className="ml-2 inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <TriangleAlert className="size-3" />
                              {t("settings.keybindings.conflict", {
                                names: conflictNames.join(", "),
                              })}
                            </span>
                          )
                          : null}
                      </span>
                      {changed
                        ? (
                          <Badge variant="secondary" className="text-[10px]">
                            {t("settings.keybindings.overrideBadge")}
                          </Badge>
                        )
                        : null}
                      <kbd
                        className={cn(
                          "min-w-28 shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-[10px] text-muted-foreground",
                          recording && "border-primary text-foreground",
                        )}
                      >
                        {recording
                          ? t("settings.keybindings.recording")
                          : label ?? t("settings.keybindings.none")}
                      </kbd>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRecordingId(recording ? null : command.id)}
                        aria-label={t("settings.keybindings.changeAria", {
                          name: t(command.titleKey),
                        })}
                        className="h-7 text-[10px]"
                      >
                        {recording
                          ? t("settings.keybindings.cancel")
                          : t("settings.keybindings.change")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!changed}
                        onClick={() => resetKeybindingOverride(command.id)}
                        aria-label={t("settings.keybindings.resetAria", {
                          name: t(command.titleKey),
                        })}
                        title={defaultLabel
                          ? t("settings.keybindings.defaultHint", { chord: defaultLabel })
                          : t("settings.keybindings.unbind")}
                        className="h-7 text-[10px]"
                      >
                        {t("settings.keybindings.reset")}
                      </Button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
    </section>
  );
}
