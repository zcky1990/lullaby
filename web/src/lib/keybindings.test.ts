import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: {
    saveUiPreferences: vi.fn(async () => ({ preferences: {} })),
    getUiPreferences: vi.fn(async () => ({ preferences: {} })),
  },
}));

import { api } from "@/lib/api";
import {
  COMMANDS,
  chordFromEvent,
  commandIdForChord,
  displayChord,
  displayChordString,
  findKeybindingConflicts,
  getCommand,
  getKeybindingOverrides,
  installKeybindings,
  KEYBINDINGS_STORAGE_KEY,
  loadKeybindingOverrides,
  matchesChord,
  normalizeChordString,
  parseChord,
  readStoredKeybindingOverrides,
  resetAllKeybindingOverrides,
  resetKeybindingOverride,
  resetKeybindingsForTest,
  resolveCommandChord,
  sanitizeKeybindingOverrides,
  serializeChord,
  setKeybindingCaptureSuspended,
  setKeybindingOverride,
  type Chord,
} from "@/lib/keybindings";
import {
  hasCommandHandler,
  registerCommandHandler,
  resetCommandHandlers,
  runCommand,
} from "@/lib/commands";

beforeEach(() => {
  localStorage.clear();
  resetKeybindingsForTest();
  resetCommandHandlers();
  vi.mocked(api.saveUiPreferences).mockClear();
});

afterEach(() => {
  resetKeybindingsForTest();
  resetCommandHandlers();
});

describe("parseChord", () => {
  it("mengurai modifier Mod/Ctrl/Cmd dan Shift/Alt", () => {
    expect(parseChord("Mod+Shift+P")).toEqual({
      mod: true,
      shift: true,
      alt: false,
      key: "p",
    });
    expect(parseChord("ctrl+alt+k")).toEqual({ mod: true, shift: false, alt: true, key: "k" });
    expect(parseChord("Cmd+Option+ArrowLeft")).toEqual({
      mod: true,
      shift: false,
      alt: true,
      key: "arrowleft",
    });
  });

  it("menerima chord tanpa modifier dan simbol", () => {
    expect(parseChord("Shift+Alt+F")).toEqual({ mod: false, shift: true, alt: true, key: "f" });
    expect(parseChord("Mod+=")).toEqual({ mod: true, shift: false, alt: false, key: "=" });
    expect(parseChord("Mod+-")).toEqual({ mod: true, shift: false, alt: false, key: "-" });
    expect(parseChord("Mod+0")).toEqual({ mod: true, shift: false, alt: false, key: "0" });
  });

  it("menolak input kosong / tidak dikenal", () => {
    expect(parseChord("")).toBeNull();
    expect(parseChord(null)).toBeNull();
    expect(parseChord("Mod")).toBeNull();
    expect(parseChord("Hyper+P")).toBeNull();
  });

  it("menyerialkan ke bentuk kanonik dan label tampilan", () => {
    const chord = parseChord("shift+mod+p") as Chord;
    expect(serializeChord(chord)).toBe("Mod+Shift+P");
    expect(displayChord(chord)).toBe("Cmd/Ctrl+Shift+P");
    expect(normalizeChordString("shift+mod+p")).toBe("Mod+Shift+P");
    expect(displayChordString("Mod+ArrowLeft")).toBe("Cmd/Ctrl+←");
    expect(normalizeChordString("bukan chord+")).toBeNull();
  });
});

describe("pencocokan event", () => {
  it("chordFromEvent memakai metaKey || ctrlKey sebagai Mod", () => {
    expect(chordFromEvent({ key: "P", metaKey: true, shiftKey: true })).toEqual({
      mod: true,
      shift: true,
      alt: false,
      key: "p",
    });
    expect(chordFromEvent({ key: "p", ctrlKey: true })).toEqual({
      mod: true,
      shift: false,
      alt: false,
      key: "p",
    });
    // Menekan modifier saja bukan chord.
    expect(chordFromEvent({ key: "Shift", shiftKey: true })).toBeNull();
  });

  it("matchesChord membedakan jumlah modifier", () => {
    const chord = parseChord("Mod+P") as Chord;
    expect(matchesChord(chord, { key: "p", metaKey: true })).toBe(true);
    expect(matchesChord(chord, { key: "p", ctrlKey: true })).toBe(true);
    expect(matchesChord(chord, { key: "p", metaKey: true, shiftKey: true })).toBe(false);
    expect(matchesChord(chord, { key: "p" })).toBe(false);
  });

  it("menerima alias simbol zoom (Equal / Digit0)", () => {
    expect(matchesChord(parseChord("Mod+=") as Chord, { key: "+", metaKey: true })).toBe(true);
    expect(matchesChord(parseChord("Mod+=") as Chord, { key: "=", metaKey: true })).toBe(true);
    expect(
      matchesChord(parseChord("Mod+=") as Chord, { key: "=", code: "Equal", metaKey: true }),
    ).toBe(true);
    expect(
      matchesChord(parseChord("Mod+0") as Chord, { key: ")", code: "Digit0", metaKey: true }),
    ).toBe(true);
    expect(
      matchesChord(parseChord("Mod+-") as Chord, { key: "-", code: "NumpadSubtract", ctrlKey: true }),
    ).toBe(true);
    // Simbol yang butuh Shift fisik (`+` / `_`) tetap cocok dengan chord tanpa Shift.
    expect(
      matchesChord(parseChord("Mod+=") as Chord, { key: "+", metaKey: true, shiftKey: true }),
    ).toBe(true);
    expect(
      matchesChord(parseChord("Mod+-") as Chord, { key: "_", metaKey: true, shiftKey: true }),
    ).toBe(true);
  });
});

describe("registry COMMANDS", () => {
  it("setiap chord default bisa diurai dan tidak ada konflik bawaan", () => {
    for (const command of COMMANDS) {
      expect(getCommand(command.id)?.titleKey).toBe(command.titleKey);
      if (!command.defaultChord) continue;
      expect(normalizeChordString(command.defaultChord), command.id).not.toBeNull();
      const chord = parseChord(command.defaultChord) as Chord;
      // Chord global wajib punya minimal satu modifier supaya tidak menelan ketikan.
      expect(chord.mod || chord.alt || chord.shift, command.id).toBe(true);
    }
    expect(findKeybindingConflicts()).toEqual([]);
  });

  it("memuat pintasan lama yang dipindah dari listener tersebar", () => {
    expect(resolveCommandChord("palette.open")).toBe("Mod+Shift+P");
    expect(resolveCommandChord("quickOpen.open")).toBe("Mod+P");
    expect(resolveCommandChord("view.toggleFocusMode")).toBe("Mod+Shift+D");
    expect(resolveCommandChord("view.toggleProblems")).toBe("Mod+Shift+M");
    expect(resolveCommandChord("file.save")).toBe("Mod+S");
    expect(resolveCommandChord("chat.addSelection")).toBe("Mod+L");
    expect(resolveCommandChord("document.format")).toBe("Shift+Alt+F");
    expect(resolveCommandChord("zoom.in")).toBe("Mod+=");
  });

  it("commandIdForChord menemukan command dari chord", () => {
    expect(commandIdForChord("Mod+Shift+P")).toBe("palette.open");
    expect(commandIdForChord(parseChord("Mod+P") as Chord)).toBe("quickOpen.open");
    expect(commandIdForChord("Mod+Shift+Z")).toBeNull();
  });
});

describe("override pengguna", () => {
  it("menyimpan override ke localStorage + ui_preferences dan berlaku langsung", () => {
    setKeybindingOverride("quickOpen.open", "Mod+Shift+O");
    expect(resolveCommandChord("quickOpen.open")).toBe("Mod+Shift+O");
    expect(getKeybindingOverrides()).toEqual({ "quickOpen.open": "Mod+Shift+O" });
    expect(readStoredKeybindingOverrides()).toEqual({ "quickOpen.open": "Mod+Shift+O" });
    expect(localStorage.getItem(KEYBINDINGS_STORAGE_KEY)).toContain("Mod+Shift+O");
    expect(api.saveUiPreferences).toHaveBeenCalledWith({
      keybindings: { "quickOpen.open": "Mod+Shift+O" },
    });
  });

  it("string kosong = unbind, reset mengembalikan default", () => {
    setKeybindingOverride("file.save", "");
    expect(resolveCommandChord("file.save")).toBeNull();
    resetKeybindingOverride("file.save");
    expect(resolveCommandChord("file.save")).toBe("Mod+S");
    expect(getKeybindingOverrides()).toEqual({});
  });

  it("resetAllKeybindingOverrides menghapus semua override", () => {
    setKeybindingOverride("file.save", "Mod+Shift+S");
    setKeybindingOverride("zoom.in", "Mod+Shift+=");
    resetAllKeybindingOverrides();
    expect(getKeybindingOverrides()).toEqual({});
    expect(resolveCommandChord("file.save")).toBe("Mod+S");
  });

  it("menolak id command yang tidak dikenal", () => {
    setKeybindingOverride("tidak.ada", "Mod+Shift+Q");
    expect(getKeybindingOverrides()).toEqual({});
  });

  it("sanitize membuang id asing dan chord tidak valid", () => {
    expect(
      sanitizeKeybindingOverrides({
        "file.save": "mod+shift+s",
        "quickOpen.open": "",
        "tidak.ada": "Mod+Q",
        "zoom.reset": "Hyper+Z",
      }),
    ).toEqual({ "file.save": "Mod+Shift+S", "quickOpen.open": "" });
    expect(sanitizeKeybindingOverrides(null)).toEqual({});
    expect(sanitizeKeybindingOverrides(["Mod+P"])).toEqual({});
  });

  it("deteksi konflik saat dua command memakai chord sama", () => {
    setKeybindingOverride("quickOpen.open", "Mod+Shift+P");
    const conflicts = findKeybindingConflicts();
    expect(conflicts).toEqual([
      { chord: "Mod+Shift+P", commandIds: ["palette.open", "quickOpen.open"] },
    ]);
  });

  it("loadKeybindingOverrides memakai nilai server", async () => {
    vi.mocked(api.getUiPreferences).mockResolvedValueOnce({
      preferences: { keybindings: { "file.save": "Mod+Alt+S" } },
    });
    await loadKeybindingOverrides();
    expect(getKeybindingOverrides()).toEqual({ "file.save": "Mod+Alt+S" });
    expect(resolveCommandChord("file.save")).toBe("Mod+Alt+S");
  });
});

describe("installKeybindings", () => {
  it("menjalankan command dari chord dan menelan event", () => {
    const run = vi.fn();
    registerCommandHandler("palette.open", run);
    const uninstall = installKeybindings({ run: (id) => run(id) });
    const later = vi.fn();
    window.addEventListener("keydown", later, { capture: true });
    const event = new KeyboardEvent("keydown", {
      key: "p",
      metaKey: true,
      shiftKey: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(later).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith("palette.open");

    window.removeEventListener("keydown", later, { capture: true });
    uninstall();
  });

  it("tidak menelan event untuk command yang belum punya handler", () => {
    const uninstall = installKeybindings({ run: vi.fn() });
    const event = new KeyboardEvent("keydown", {
      key: "p",
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    uninstall();
  });

  it("mengikuti override pengguna", () => {
    const run = vi.fn();
    registerCommandHandler("file.save", run);
    setKeybindingOverride("file.save", "Mod+Alt+S");
    const uninstall = installKeybindings({ run: (id) => run(id) });

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", metaKey: true, cancelable: true }),
    );
    expect(run).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", metaKey: true, altKey: true, cancelable: true }),
    );
    expect(run).toHaveBeenCalledWith("file.save");
    uninstall();
  });

  it("diam saat perekam keybinding sedang aktif (Global Settings → Keybindings)", () => {
    const run = vi.fn();
    registerCommandHandler("palette.open", run);
    const uninstall = installKeybindings({ run: (id) => run(id) });
    // Perekam dipasang setelah listener global; kalau event ditelan di sini,
    // chord yang sudah terpakai tidak akan pernah terekam.
    const recorder = vi.fn();
    window.addEventListener("keydown", recorder, { capture: true });
    setKeybindingCaptureSuspended(true);

    const event = new KeyboardEvent("keydown", {
      key: "p",
      metaKey: true,
      shiftKey: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(recorder).toHaveBeenCalledTimes(1);

    window.removeEventListener("keydown", recorder, { capture: true });
    setKeybindingCaptureSuspended(false);
    uninstall();
  });

  it("mengabaikan keydown berulang (repeat) dan IME", () => {
    const run = vi.fn();
    registerCommandHandler("palette.open", run);
    const uninstall = installKeybindings({ run: (id) => run(id) });

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "p",
        metaKey: true,
        shiftKey: true,
        repeat: true,
        cancelable: true,
      }),
    );
    expect(run).not.toHaveBeenCalled();
    uninstall();
  });
});

describe("bus command", () => {
  it("runCommand meneruskan argumen dan melempar bila belum terdaftar", async () => {
    const handler = vi.fn();
    const dispose = registerCommandHandler("project.switch", handler);
    expect(hasCommandHandler("project.switch")).toBe(true);

    await runCommand("project.switch", { projectId: "p1" });
    expect(handler).toHaveBeenCalledWith({ projectId: "p1" });

    dispose();
    expect(hasCommandHandler("project.switch")).toBe(false);
    await expect(runCommand("project.switch")).rejects.toThrow(/command_not_registered/);
  });
});
