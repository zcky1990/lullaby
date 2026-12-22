import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allRowsSelected,
  filterSessionRows,
  formatSessionRelativeWhen,
  formatSessionWhen,
  groupSessionsByRecency,
  pruneSessionSelection,
  toggleAllSessionSelection,
  toggleSessionSelection,
} from "@/lib/chat-sessions-list";
import { messages } from "@/lib/i18n/messages";

/**
 * Guard panel **Kelola sesi chat**: tab Sesi di sidebar kanan,
 * pengganti dropdown title bar / dialog `ChatSessionsManager`.
 */
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const menu = read("../components/chat/ChatSessionsMenu.tsx");
const legacyManager = read("../components/chat/ChatSessionsManager.tsx");
const titleBar = read("../components/TitleBar.tsx");
const sidebar = read("../components/ChatSidebar.tsx");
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

    const hidden = new Set(["s3"]);
    const afterAll = toggleAllSessionSelection(visible, hidden);
    expect([...afterAll].sort()).toEqual(["s2", "s3"]);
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

  it("mengelompokkan sesi hari ini, kemarin, dan lebih lama", () => {
    const now = new Date(2026, 11, 22, 18, 0, 0);
    const grouped = groupSessionsByRecency([
      { id: "today", updatedAt: new Date(2026, 11, 22, 8, 0, 0).toISOString() },
      {
        id: "yesterday",
        updatedAt: new Date(2026, 11, 21, 18, 0, 0).toISOString(),
      },
      { id: "old", updatedAt: new Date(2026, 0, 2, 3, 4, 5).toISOString() },
      { id: "broken", updatedAt: "" },
    ], now);
    expect(grouped.map((group) => group.recency)).toEqual([
      "today",
      "yesterday",
      "earlier",
    ]);
    expect(grouped[0].sessions.map((row) => row.id)).toEqual(["today"]);
    expect(grouped[1].sessions.map((row) => row.id)).toEqual(["yesterday"]);
    expect(grouped[2].sessions.map((row) => row.id)).toEqual(["old", "broken"]);
  });

  it("waktu ringkas memakai jam, kemarin, atau tanggal pendek", () => {
    const now = new Date(2026, 11, 22, 18, 0, 0);
    expect(formatSessionRelativeWhen("", "id", now)).toBe("");
    expect(formatSessionRelativeWhen("bukan tanggal", "en", now)).toBe("");
    expect(
      formatSessionRelativeWhen(
        new Date(2026, 11, 22, 8, 15, 0).toISOString(),
        "id",
        now,
      ),
    ).not.toBe("");
    expect(
      formatSessionRelativeWhen(
        new Date(2026, 11, 21, 8, 15, 0).toISOString(),
        "en",
        now,
      ).toLowerCase(),
    ).toContain("yesterday");
    expect(
      formatSessionRelativeWhen(
        new Date(2026, 0, 2, 3, 4, 5).toISOString(),
        "en",
        now,
      ),
    ).not.toBe("");
  });
});

describe("panel Kelola sesi chat", () => {
  it("berupa panel sidebar, bukan dialog atau dropdown", () => {
    expect(menu).toContain("data-chat-sessions-panel");
    expect(menu).not.toContain("DropdownMenu");
    expect(menu).not.toContain("Dialog");
    expect(menu).not.toContain('from "@/components/ui/dialog"');
    expect(menu).not.toContain('from "@/components/ui/dropdown-menu"');
  });

  it("menyediakan cari, buka, hapus satu baris, dan hapus banyak", () => {
    expect(menu).toContain("filterSessionRows");
    expect(menu).toContain("toggleAllSessionSelection");
    expect(menu).toContain("groupSessionsByRecency");
    expect(menu).toContain("SessionDisclosure");
    expect(menu).toContain('t("chat.sessions.searchPlaceholder")');
    expect(menu).toContain("chat.sessions.deleteOneAria");
    expect(menu).toContain('t("chat.sessions.deleteSelected"');
    expect(menu).toContain('t("chat.sessions.view.agent")');
    expect(menu).toContain('t("chat.sessions.new")');
    expect(menu).toContain("CliAgentSessionsList");
    expect(menu).toContain("onOpenSession");
    expect(menu).toContain("onNewSession");
  });

  it("semua penghapusan lewat bulk-delete transaksional", () => {
    expect(menu).toContain("api.deleteChatSessions(");
    expect(menu).not.toContain("api.deleteChatSession(");
    expect(menu).toContain("confirm(");
    expect(menu).toContain("onDeleted?.(");
  });

  it("sidebar kanan menampilkan tab Chat dan Sesi", () => {
    expect(sidebar).toContain('role="tablist"');
    expect(sidebar).toContain('t("chat.sidebar.tab.chat")');
    expect(sidebar).toContain('t("chat.sidebar.tab.session")');
    expect(sidebar).toContain("<ChatSessionsMenu");
    expect(sidebar).toContain("CHAT_SIDEBAR_TAB_EVENT");
    expect(sidebar).toContain('setAttribute("hidden", "until-found")');
  });

  it("title bar hanya toggle Chat, tanpa menu sesi", () => {
    expect(titleBar).toContain("MessageSquare");
    expect(titleBar).toContain("onToggleChat");
    expect(titleBar).toContain('t("toolbar.chat")');
    expect(titleBar).toContain("aria-pressed={chatOpen}");
    expect(titleBar).not.toContain("ChatSessionsMenu");
    expect(titleBar).not.toContain("readActiveProjectId");
    const focus = titleBar.indexOf('t("toolbar.focus.on")');
    const chat = titleBar.indexOf('t("toolbar.chat")');
    const settings = titleBar.indexOf('t("toolbar.settings")');
    expect(focus).toBeGreaterThan(-1);
    expect(chat).toBeGreaterThan(focus);
    expect(settings).toBeGreaterThan(chat);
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
      "chat.sidebar.tab.chat",
      "chat.sidebar.tab.session",
      "chat.sidebar.tabsAria",
      "chat.sessions.count",
      "chat.sessions.searchPlaceholder",
      "chat.sessions.searchAria",
      "chat.sessions.searchEmpty",
      "chat.sessions.selectOne",
      "chat.sessions.deleteOneAria",
      "chat.sessions.deleteOneConfirm",
      "chat.sessions.needProject",
      "chat.sessions.groupsAria",
      "chat.sessions.group.today",
      "chat.sessions.group.yesterday",
      "chat.sessions.group.earlier",
    ];
    for (const key of keys) {
      expect(messages.id[key], `id:${key}`).toBeTruthy();
      expect(messages.en[key], `en:${key}`).toBeTruthy();
    }
  });
});
