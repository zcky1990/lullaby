import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allRowsSelected,
  filterSessionRows,
  formatSessionWhen,
  pruneSessionSelection,
  toggleAllSessionSelection,
  toggleSessionSelection,
} from "@/lib/chat-sessions-list";
import { messages } from "@/lib/i18n/messages";

/**
 * Guard menu **Kelola sesi chat** (VSX-7): panel dropdown di title bar,
 * pengganti dialog `ChatSessionsManager` yang dulu dipasang di footer composer.
 */
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const menu = read("../components/chat/ChatSessionsMenu.tsx");
const legacyManager = read("../components/chat/ChatSessionsManager.tsx");
const titleBar = read("../components/TitleBar.tsx");
const banner = read("../components/ChatBackgroundRunBanner.tsx");

const rows = [
  {
    id: "s1",
    title: "Perbaiki explorer",
    source: "local",
    updatedAt: "2026-01-02 03:04:05",
  },
  {
    id: "s2",
    title: "Cursor: refactor tab",
    source: "cursor",
    updatedAt: "2026-01-01 00:00:00",
  },
  { id: "s3", title: "Dialog manage chat", source: "local", updatedAt: "" },
];

describe("chat-sessions-list: helper murni", () => {
  it("menyaring berdasarkan judul atau id (case-insensitive)", () => {
    expect(filterSessionRows(rows, "").map((row) => row.id)).toEqual([
      "s1",
      "s2",
      "s3",
    ]);
    expect(filterSessionRows(rows, "  EXPLORER ").map((row) => row.id)).toEqual(
      ["s1"],
    );
    expect(filterSessionRows(rows, "cursor").map((row) => row.id)).toEqual([
      "s2",
    ]);
    expect(filterSessionRows(rows, "s3").map((row) => row.id)).toEqual(["s3"]);
    expect(filterSessionRows(rows, "tidak-ada")).toEqual([]);
  });

  it("toggle satu baris tanpa memutasi set lama", () => {
    const start = new Set(["s1"]);
    const added = toggleSessionSelection(start, "s2");
    expect([...added].sort()).toEqual(["s1", "s2"]);
    expect([...start]).toEqual(["s1"]);
    const removed = toggleSessionSelection(added, "s1");
    expect([...removed]).toEqual(["s2"]);
  });

  it("membuang id yang sesinya sudah tidak ada", () => {
    const next = pruneSessionSelection(new Set(["s1", "hilang"]), rows);
    expect([...next]).toEqual(["s1"]);
    const empty = pruneSessionSelection(new Set(), rows);
    expect(empty.size).toBe(0);
  });

  it("pilih semua hanya menyentuh baris yang terlihat", () => {
    const visible = filterSessionRows(rows, "cursor");
    expect(allRowsSelected(visible, new Set())).toBe(false);
    const selected = toggleAllSessionSelection(visible, new Set());
    expect([...selected]).toEqual(["s2"]);
    expect(allRowsSelected(visible, selected)).toBe(true);

    // Baris yang disembunyikan filter tidak ikut terhapus dari pilihan.
    const hidden = new Set(["s3"]);
    const afterAll = toggleAllSessionSelection(visible, hidden);
    expect([...afterAll].sort()).toEqual(["s2", "s3"]);
    // Klik lagi = kosongkan hanya baris yang terlihat.
    const cleared = toggleAllSessionSelection(visible, afterAll);
    expect([...cleared]).toEqual(["s3"]);
  });

  it("format waktu SQLite UTC jadi waktu lokal, nilai rusak jadi kosong", () => {
    expect(formatSessionWhen("")).toBe("");
    expect(formatSessionWhen(null)).toBe("");
    expect(formatSessionWhen("bukan tanggal")).toBe("");
    expect(formatSessionWhen("2026-01-02 03:04:05")).not.toBe("");
    expect(formatSessionWhen("2026-01-02T03:04:05Z")).not.toBe("");
  });
});

describe("menu Kelola sesi chat", () => {
  it("berupa menu dropdown, bukan dialog", () => {
    expect(menu).toContain("DropdownMenu");
    expect(menu).toContain("DropdownMenuTrigger");
    expect(menu).toContain("DropdownMenuContent");
    expect(menu).not.toContain("Dialog");
    expect(menu).not.toContain('from "@/components/ui/dialog"');
  });

  it("menyediakan cari, hapus satu baris, dan hapus banyak", () => {
    expect(menu).toContain("filterSessionRows");
    expect(menu).toContain("toggleAllSessionSelection");
    expect(menu).toContain('t("chat.sessions.searchPlaceholder")');
    expect(menu).toContain('t("chat.sessions.deleteOneAria"');
    expect(menu).toContain('t("chat.sessions.deleteSelected"');
    expect(menu).toContain('t("chat.sessions.view.agent")');
    expect(menu).toContain("CliAgentSessionsList");
  });

  it("semua penghapusan lewat bulk-delete transaksional", () => {
    expect(menu).toContain("api.deleteChatSessions(");
    expect(menu).not.toContain("api.deleteChatSession(");
    expect(menu).toContain("confirm(");
    expect(menu).toContain("onDeleted?.(");
  });

  it("trigger tidak memulai drag window di title bar", () => {
    expect(menu).toContain("data-no-window-drag");
  });

  it("menggabungkan toggle Chat dengan menu sesi di title bar", () => {
    expect(menu).toContain("ButtonGroup");
    expect(menu).toContain("onToggleChat");
    expect(menu).toContain("MessageSquare");
    expect(menu).toContain("ChevronDown");
    expect(menu).toContain('t("toolbar.chat")');
    expect(menu).toContain("aria-pressed={chatOpen}");
  });

  it("dipasang di title bar antara Focus dan Settings", () => {
    expect(titleBar).toContain('from "@/components/chat/ChatSessionsMenu"');
    expect(titleBar).toContain("<ChatSessionsMenu");
    expect(titleBar).toContain("readActiveProjectId()");
    expect(titleBar).toContain("onToggleChat={onToggleChat}");
    expect(titleBar).not.toContain("MessageSquare");
    const focus = titleBar.indexOf('t("toolbar.focus.on")');
    const manage = titleBar.indexOf("<ChatSessionsMenu");
    const settings = titleBar.indexOf('t("toolbar.settings")');
    expect(focus).toBeGreaterThan(-1);
    expect(manage).toBeGreaterThan(focus);
    expect(settings).toBeGreaterThan(manage);
  });

  it("footer composer tidak lagi merender tombol/dialog Kelola sesi", () => {
    expect(banner).not.toContain("@/components/chat/ChatSessionsManager");
    expect(banner).not.toContain("@/components/chat/ChatSessionsMenu");
    expect(banner).not.toContain("<ChatSessionsManager");
    expect(banner).not.toContain("<ChatSessionsMenu");
    expect(banner).toContain("useChatRunStream");
  });

  it("nama lama tetap kompatibel (alias tipis)", () => {
    expect(legacyManager).toContain("ChatSessionsMenu as ChatSessionsManager");
    expect(legacyManager).not.toContain("DialogContent");
  });

  it("kunci i18n menu ada di kedua bahasa", () => {
    const keys = [
      "chat.sessions.count",
      "chat.sessions.searchPlaceholder",
      "chat.sessions.searchAria",
      "chat.sessions.searchEmpty",
      "chat.sessions.selectOne",
      "chat.sessions.deleteOneAria",
      "chat.sessions.deleteOneConfirm",
    ];
    for (const key of keys) {
      expect(messages.id[key], `id:${key}`).toBeTruthy();
      expect(messages.en[key], `en:${key}`).toBeTruthy();
    }
  });
});
