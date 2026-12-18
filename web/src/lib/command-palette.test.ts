import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator, messages } from "@/lib/i18n";
import { COMMANDS } from "@/lib/keybindings";
import {
  buildCommandItems,
  buildProjectItems,
  buildRoleItems,
  buildSkillItems,
  buildWorkflowItems,
  filterPaletteItems,
  groupPaletteItems,
  paletteScore,
} from "@/lib/command-palette-items";
import { resetCommandHandlers, runCommand } from "@/lib/commands";
import {
  installDefaultCommandHandlers,
  activateMenu,
} from "@/lib/command-actions";
import {
  closeCommandPalette,
  isCommandPaletteOpen,
  openCommandPalette,
} from "@/lib/command-palette";
import { isReportsDialogOpen, closeReportsDialog } from "@/lib/reports-dialog";
import { readLayoutMode } from "@/lib/layout-mode";
import { CHAT_PRESET_EVENT, type ChatPresetDetail } from "@/lib/chat-preset-events";

const t = createTranslator(messages, "en");
const run = vi.fn();

beforeEach(() => {
  run.mockReset();
  resetCommandHandlers();
  closeCommandPalette();
  closeReportsDialog();
  document.body.innerHTML = "";
});

afterEach(() => {
  resetCommandHandlers();
  closeCommandPalette();
  closeReportsDialog();
});

describe("item palette dari registry", () => {
  it("membuat satu item per command statis dengan judul terjemahan", () => {
    const items = buildCommandItems(t, run);
    expect(items).toHaveLength(COMMANDS.length);
    const palette = items.find((item) => item.id === "palette.open");
    expect(palette?.title).toBe(t("command.palette.open"));
    expect(palette?.chord).toBe("Cmd/Ctrl+Shift+P");
    expect(palette?.category).toBe(t("command.category.general"));
    // Command tanpa chord default tidak menampilkan label chord.
    expect(items.find((item) => item.id === "menu.git")?.chord).toBeNull();
  });

  it("item command menjalankan runCommand(id)", async () => {
    const items = buildCommandItems(t, run);
    await items.find((item) => item.id === "view.toggleFocusMode")?.run();
    expect(run).toHaveBeenCalledWith("view.toggleFocusMode");
  });
});

describe("item palette dinamis", () => {
  it("project → command project.switch dengan projectId", async () => {
    const items = buildProjectItems(
      t,
      [{
        id: "p1",
        name: "Lullaby",
        workspace_path: "/tmp/ws",
        document_path: null,
        docmost_space_id: null,
        jira_project_key: null,
        github_repo: null,
        created_at: "",
        updated_at: "",
      }],
      run,
    );
    expect(items[0].id).toBe("project:p1");
    expect(items[0].title).toContain("Lullaby");
    expect(items[0].detail).toBe("/tmp/ws");
    await items[0].run();
    expect(run).toHaveBeenCalledWith("project.switch", { projectId: "p1" });
  });

  it("workflow → command workflow.run dan melewati workflow rusak", async () => {
    const items = buildWorkflowItems(
      t,
      [
        { slug: "build", name: "Build", path: "x", source: "app", stepCount: 1 },
        {
          slug: "broken",
          name: "Broken",
          path: "y",
          source: "app",
          stepCount: 0,
          error: "yaml invalid",
        },
      ],
      run,
    );
    expect(items.map((item) => item.id)).toEqual(["workflow:build"]);
    await items[0].run();
    expect(run).toHaveBeenCalledWith("workflow.run", { slug: "build" });
  });

  it("role & skill → command chat.startWithRole / chat.startWithSkill", async () => {
    const roles = buildRoleItems(
      t,
      [{ id: "r1", name: "Reviewer", description: "Code review", persona: "…", updatedAt: "" }],
      run,
    );
    expect(roles[0].title).toContain("Reviewer");
    await roles[0].run();
    expect(run).toHaveBeenCalledWith("chat.startWithRole", { roleId: "r1" });

    const skills = buildSkillItems(
      t,
      [
        {
          id: "code-review",
          name: "code-review",
          description: "Review perubahan",
          source: "builtin",
          path: ".agents/skills/code-review",
          enabled: true,
        },
      ],
      run,
    );
    expect(skills[0].id).toBe("chat.skill:code-review");
    await skills[0].run();
    expect(run).toHaveBeenCalledWith("chat.startWithSkill", { skillName: "code-review" });
  });
});

describe("filterPaletteItems", () => {
  const items = buildCommandItems(t, run);

  it("query kosong mengembalikan semua item", () => {
    expect(filterPaletteItems(items, "   ")).toHaveLength(items.length);
  });

  it("mencocokkan judul dan kata kunci", () => {
    const focus = filterPaletteItems(items, "focus");
    expect(focus[0].id).toBe("view.toggleFocusMode");

    // "deep work" hanya ada di keywords, bukan di judul.
    expect(filterPaletteItems(items, "deep work").map((item) => item.id)).toContain(
      "view.toggleFocusMode",
    );
  });

  it("mengembalikan kosong saat tidak ada yang cocok", () => {
    expect(filterPaletteItems(items, "zzz-tidak-ada")).toEqual([]);
  });

  it("paletteScore mengutamakan awalan judul", () => {
    const items2 = buildCommandItems(t, run);
    const zoomIn = items2.find((item) => item.id === "zoom.in")!;
    expect(paletteScore(zoomIn, "zoom in")).toBeGreaterThan(0);
    expect(paletteScore(zoomIn, "zzz")).toBe(-1);
  });

  it("groupPaletteItems mengelompokkan per kategori", () => {
    const groups = groupPaletteItems(items);
    expect(groups.every((group) => group.items.length > 0)).toBe(true);
    const total = groups.reduce((sum, group) => sum + group.items.length, 0);
    expect(total).toBe(items.length);
  });
});

describe("installDefaultCommandHandlers", () => {
  it("aksi tanpa state shell bisa dijalankan lewat runCommand", async () => {
    const dispose = installDefaultCommandHandlers();
    try {
      await runCommand("palette.open");
      expect(isCommandPaletteOpen()).toBe(true);

      await runCommand("view.openReports");
      expect(isReportsDialogOpen()).toBe(true);

      await runCommand("view.toggleFocusMode");
      expect(readLayoutMode()).toBe("focus");
    } finally {
      dispose();
    }
  });

  it("activateMenu mengklik tombol activity bar yang sesuai", async () => {
    const click = vi.fn();
    const nav = document.createElement("nav");
    const button = document.createElement("button");
    button.setAttribute("data-menu", "ticket");
    button.addEventListener("click", click);
    nav.append(button);
    document.body.append(nav);

    expect(activateMenu("ticket")).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(activateMenu("git")).toBe(false);
  });

  it("chat.startWithSkill mengirim preset ke ChatSidebar", async () => {
    const events: ChatPresetDetail[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<ChatPresetDetail>).detail);
    };
    window.addEventListener(CHAT_PRESET_EVENT, listener);
    const dispose = installDefaultCommandHandlers();
    try {
      await runCommand("chat.startWithRole", { roleId: "r1" });
      await runCommand("chat.startWithSkill", { skillName: "code-review" });
    } finally {
      dispose();
      window.removeEventListener(CHAT_PRESET_EVENT, listener);
    }
    expect(events).toEqual([
      { roleId: "r1", focus: true },
      { skillName: "code-review", focus: true },
    ]);
  });
});
