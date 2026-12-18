import { useEffect, type ComponentType } from "react";
import {
  Clock,
  FileText,
  FlaskConical,
  FolderTree,
  GitBranch,
  LayoutGrid,
  ScrollText,
  Search,
  Settings,
  SlidersHorizontal,
  SquareTerminal,
  Ticket,
  TriangleAlert,
  Workflow,
} from "lucide-react";
import { CurlIcon } from "@/components/CurlIcon";
import { DocStudioPanel } from "@/components/DocStudioPanel";
import { ProblemsTab } from "@/components/ProblemsTab";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  requestOpenProblem,
  setProblemsPanelOpen,
  toggleProblemsPanel,
  useProblemsPanelOpen,
} from "@/lib/problems";
import { cn } from "@/lib/utils";

export type Menu =
  | "workspace"
  | "files"
  | "find"
  | "problems"
  | "terminal"
  | "git"
  | "document"
  | "docstudio"
  | "ticket"
  | "workflow"
  | "api"
  | "cron"
  | "tests"
  | "settings"
  | "global";

/** Lebar panel Doc Studio (dirender dari sini, bukan dari `App.tsx`). */
const DOC_STUDIO_WIDTH = 288;
/** Lebar panel Problems (VSX-2), sama seperti panel Doc Studio. */
const PROBLEMS_WIDTH = 288;

type MenuIcon = ComponentType<{ className?: string }>;

const ITEMS: {
  id: Menu;
  labelKey: string;
  icon: MenuIcon;
  requiresProject?: boolean;
  requiresWorkspace?: boolean;
  group: "main" | "tools";
}[] = [
  { id: "workspace", labelKey: "nav.workspace", icon: LayoutGrid, group: "main" },
  {
    id: "files",
    labelKey: "nav.files",
    icon: FolderTree,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    id: "find",
    labelKey: "nav.find",
    icon: Search,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    // VSX-2: panel Problems (diagnostics Monaco + LSP). Panelnya dirender di
    // bawah (sibling `<aside>`), jadi tidak butuh perubahan shell.
    id: "problems",
    labelKey: "nav.problems",
    icon: TriangleAlert,
    requiresProject: true,
    group: "main",
  },
  { id: "document", labelKey: "nav.document", icon: FileText, group: "main" },
  {
    id: "docstudio",
    labelKey: "nav.docStudio",
    icon: ScrollText,
    requiresProject: true,
    group: "main",
  },
  { id: "ticket", labelKey: "nav.ticket", icon: Ticket, group: "main" },
  {
    id: "workflow",
    labelKey: "nav.workflow",
    icon: Workflow,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    // Menu API: HTTP client ala Bruno/Postman. Butuh project + workspace karena
    // collection mode git memakai worktree dari repo project. Ikon sama dengan
    // tab (`CurlIcon`), bukan Server.
    id: "api",
    labelKey: "nav.api",
    icon: CurlIcon,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    id: "cron",
    labelKey: "nav.cron",
    icon: Clock,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    // NEXT-14: tab Test Explorer (deteksi runner workspace + hasil per file).
    id: "tests",
    labelKey: "nav.tests",
    icon: FlaskConical,
    requiresProject: true,
    requiresWorkspace: true,
    group: "main",
  },
  {
    id: "settings",
    labelKey: "nav.settings",
    icon: Settings,
    requiresProject: true,
    group: "main",
  },
  {
    id: "terminal",
    labelKey: "nav.terminal",
    icon: SquareTerminal,
    requiresProject: true,
    group: "tools",
  },
  {
    id: "git",
    labelKey: "nav.git",
    icon: GitBranch,
    requiresProject: true,
    requiresWorkspace: true,
    group: "tools",
  },
  { id: "global", labelKey: "nav.global", icon: SlidersHorizontal, group: "tools" },
];

interface Props {
  active: Menu;
  hasProject: boolean;
  hasWorkspace: boolean;
  terminalOpen?: boolean;
  onChange: (menu: Menu) => void;
}

function MenuButton({
  item,
  active,
  terminalOpen,
  problemsOpen,
  onChange,
}: {
  item: (typeof ITEMS)[number];
  active: Menu;
  terminalOpen?: boolean;
  problemsOpen?: boolean;
  onChange: (menu: Menu) => void;
}) {
  const { t } = useI18n();
  const Icon = item.icon;
  // `terminal` dan `problems` adalah panel toggle: sorotannya ikut status
  // buka/tutup panel, bukan menu aktif (menu shell tetap di panel sebelumnya).
  const selected = item.id === "terminal"
    ? !!terminalOpen
    : item.id === "problems"
    ? !!problemsOpen
    : active === item.id;
  const label = t(item.labelKey);
  return (
    <Button
      variant="ghost"
      size="icon"
      title={label}
      aria-label={label}
      data-menu={item.id}
      aria-current={selected ? "page" : undefined}
      onClick={() => onChange(item.id)}
      className={cn(
        "size-9 shrink-0 rounded-xl text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground [&_svg]:size-5",
        selected && "bg-accent text-foreground shadow-sm",
      )}
    >
      <Icon />
    </Button>
  );
}

export function ActivityBar({
  active,
  hasProject,
  hasWorkspace,
  terminalOpen,
  onChange,
}: Props) {
  const problemsOpen = useProblemsPanelOpen();

  // Panel Problems ditutup saat menu shell berpindah (mis. klik tab di strip).
  useEffect(() => {
    if (active !== "problems") setProblemsPanelOpen(false);
  }, [active]);

  // `Ctrl/Cmd+Shift+M` — pintasan VS Code untuk panel Problems.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "m") return;
      event.preventDefault();
      toggleProblemsPanel();
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, []);

  const handleChange = (next: Menu) => {
    if (next === "problems") {
      // Klik menu Problems = toggle; `onChange` dipanggil supaya panel menu
      // lain (`find`, `git`, …) yang dirender shell ikut tertutup.
      const alreadyOpen = active === "problems" && problemsOpen;
      setProblemsPanelOpen(!alreadyOpen);
      onChange("problems");
      return;
    }
    setProblemsPanelOpen(false);
    onChange(next);
  };

  const visible = ITEMS.filter(
    (item) => (!item.requiresProject || hasProject) && (!item.requiresWorkspace || hasWorkspace),
  );
  const main = visible.filter((item) => item.group === "main");
  const tools = visible.filter((item) => item.group === "tools");

  return (
    <>
      <nav
        data-activity-bar
        className="flex w-12 shrink-0 flex-col items-center border-r border-border/50 bg-[var(--activitybar)]/70 py-2 backdrop-blur-xl"
      >
        <div className="flex w-full flex-col items-center gap-0.5">
          {main.map((item) => (
            <MenuButton
              key={item.id}
              item={item}
              active={active}
              terminalOpen={terminalOpen}
              problemsOpen={problemsOpen}
              onChange={handleChange}
            />
          ))}
        </div>

        {tools.length > 0
          ? (
            <div className="mt-auto flex w-full flex-col items-center gap-0.5 border-t border-border/60 pt-2">
              {tools.map((item) => (
                <MenuButton
                  key={item.id}
                  item={item}
                  active={active}
                  terminalOpen={terminalOpen}
                  problemsOpen={problemsOpen}
                  onChange={handleChange}
                />
              ))}
            </div>
          )
          : null}
      </nav>

      {
        /*
        Panel Doc Studio dirender di sini (bukan di `App.tsx`) supaya menu baru
        tidak butuh perubahan shell: sibling `<aside>` ikut jadi flex item di
        antara rail dan `<main>`, sama seperti panel menu lain.
      */
      }
      {active === "docstudio" && hasProject
        ? (
          <aside
            style={{ width: DOC_STUDIO_WIDTH }}
            className="flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-border/50 bg-[var(--sidebar)]/70 backdrop-blur-xl"
          >
            <DocStudioPanel />
          </aside>
        )
        : null}

      {
        /*
        VSX-2: panel Problems juga dirender di sini (alasan sama dengan Doc
        Studio). Visibilitasnya dari store `lib/problems` supaya status bar dan
        `Ctrl+Shift+M` bisa membukanya tanpa meneruskan state lewat shell.
      */
      }
      {problemsOpen
        ? (
          <aside
            data-problems-panel
            style={{ width: PROBLEMS_WIDTH }}
            className="flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-border/50 bg-[var(--sidebar)]/70 backdrop-blur-xl"
          >
            <ProblemsTab
              onOpenFile={(path, line) => requestOpenProblem({ path, line })}
            />
          </aside>
        )
        : null}
    </>
  );
}
