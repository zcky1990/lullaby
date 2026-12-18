import {
  FileCode2,
  FileText,
  GitBranch,
  Globe,
  Ticket,
  TriangleAlert,
} from "lucide-react";
import type { MentionKind, MentionOption } from "@/lib/context-mention";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  options: MentionOption[];
  activeIndex: number;
  loading?: boolean;
  onSelect: (option: MentionOption) => void;
  onHover: (index: number) => void;
}

/** Ikon kategori mention — dipakai popover dan chip di composer. */
export function MentionKindIcon(
  { kind, className }: { kind: MentionKind | "category"; className?: string },
) {
  switch (kind) {
    case "file":
      return <FileCode2 className={className} aria-hidden />;
    case "doc":
      return <FileText className={className} aria-hidden />;
    case "ticket":
      return <Ticket className={className} aria-hidden />;
    case "git":
      return <GitBranch className={className} aria-hidden />;
    case "problems":
      return <TriangleAlert className={className} aria-hidden />;
    case "api":
      return <Globe className={className} aria-hidden />;
    default:
      return <FileText className={className} aria-hidden />;
  }
}

/**
 * NEXT-3 — popover autocomplete `@` di composer chat.
 *
 * Meniru `SkillMentionMenu` (listbox + `aria-selected`, navigasi keyboard
 * dipegang composer) supaya dua popover ini terasa sama. Entri `category`
 * (`@file:`, `@doc:`, …) muncul saat user baru mengetik `@`; setelah kategori
 * dipilih, daftar item kategori itu yang tampil.
 */
export function ContextMentionMenu({ options, activeIndex, loading, onSelect, onHover }: Props) {
  const { t } = useI18n();

  if (options.length === 0) {
    return (
      <div className="absolute bottom-full left-0 z-20 mb-1 w-full max-w-sm rounded-md border bg-popover p-2 text-xs text-muted-foreground shadow-md">
        {loading ? t("chat.mentionMenu.loading") : t("chat.mentionMenu.empty")}
      </div>
    );
  }

  return (
    <div
      role="listbox"
      aria-label={t("chat.mentionMenu.label")}
      className="absolute bottom-full left-0 z-20 mb-1 max-h-56 w-full max-w-sm overflow-y-auto rounded-md border bg-popover py-1 shadow-md"
    >
      {options.map((option, index) => {
        const previous = options[index - 1];
        const showHeader = option.kind !== "category" && previous?.kind !== option.kind;
        const isCategory = option.kind === "category";
        const hint = isCategory
          ? t(`chat.mention.kind.${option.value}`)
          : option.hint ?? t(`chat.mention.kind.${option.kind}`);
        return (
          <div key={`${option.kind}:${option.value}:${option.label}`}>
            {showHeader ? (
              <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t(`chat.mention.kind.${option.kind}`)}
              </div>
            ) : null}
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={cn(
                "flex w-full items-start gap-2 px-2.5 py-1.5 text-left text-xs",
                index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
              )}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                onSelect(option);
              }}
            >
              <MentionKindIcon
                kind={isCategory ? (option.value as MentionKind) : option.kind}
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs font-medium">
                  {option.label}
                </span>
                {hint ? (
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {hint}
                  </span>
                ) : null}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
