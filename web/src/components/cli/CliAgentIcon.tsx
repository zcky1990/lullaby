import antigravityBlack from "@/assets/cli/antigravity-black.png";
import antigravityWhite from "@/assets/cli/antigravity-white.png";
import cursorBlack from "@/assets/cli/cursor-black.png";
import cursorWhite from "@/assets/cli/cursor-white.png";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type CliAgentKind = "cursor" | "antigravity";

const ICONS: Record<CliAgentKind, { onLight: string; onDark: string }> = {
  cursor: { onLight: cursorBlack, onDark: cursorWhite },
  antigravity: { onLight: antigravityBlack, onDark: antigravityWhite },
};

export function cliAgentKindFromProvider(
  provider?: string | null,
): CliAgentKind | null {
  const value = (provider ?? "").trim().toLowerCase();
  if (value === "cursor-cli" || value === "cursor") return "cursor";
  if (value === "antigravity-cli" || value === "antigravity") {
    return "antigravity";
  }
  return null;
}

export function CliProviderIcon({
  provider,
  className,
}: {
  provider?: string | null;
  className?: string;
}) {
  const kind = cliAgentKindFromProvider(provider);
  if (!kind) return null;
  return <CliAgentIcon kind={kind} className={className} />;
}

export function CliAgentIcon({
  kind,
  className,
}: {
  kind: CliAgentKind;
  className?: string;
}) {
  const icons = ICONS[kind];
  return (
    <span
      className={cn("inline-flex size-4 shrink-0", className)}
      aria-hidden="true"
      data-cli-agent-icon={kind}
    >
      <img
        src={icons.onLight}
        alt=""
        width={16}
        height={16}
        className="size-full object-contain dark:hidden"
      />
      <img
        src={icons.onDark}
        alt=""
        width={16}
        height={16}
        className="hidden size-full object-contain dark:block"
      />
    </span>
  );
}

export function CliAgentBadge({
  kind,
  label,
  className,
}: {
  kind: CliAgentKind;
  label: string;
  className?: string;
}) {
  return (
    <Badge variant="outline" className={cn("gap-1 px-1.5", className)}>
      <CliAgentIcon kind={kind} className="size-3" />
      {label}
    </Badge>
  );
}
