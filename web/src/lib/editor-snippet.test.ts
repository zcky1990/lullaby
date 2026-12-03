import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  insertSnippetToken,
  MAX_SNIPPET_CHARS,
  matchEditorSnippet,
  matchSnippetCandidate,
  normalizeClipboardText,
  planAutoAddToChat,
  snippetLabel,
} from "@/lib/editor-snippet";
import { registerSelectionProvider } from "@/lib/selection-to-chat";

/**
 * Guard fitur "seleksi ringkas" dari tab editor.
 *
 * Pengguna memblok baris 1–10 di tab file lalu menempelkannya (atau menekan
 * `Cmd/Ctrl+L`) ke chat; yang muncul di chat harus referensi ringkas
 * (`src/file.ts:1-10`), bukan 10 baris kode. Isi kode tetap dikirim ke model
 * lewat lampiran teks, dan **Shift+Paste** selalu menempel teks mentah
 * (opt-out). `Cmd/Ctrl+L` tidak membuka dialog untuk seleksi seperti itu.
 */
const monacoViewer = readFileSync(
  new URL("../components/MonacoViewer.tsx", import.meta.url),
  "utf8",
);
const chatSidebar = readFileSync(
  new URL("../components/ChatSidebar.tsx", import.meta.url),
  "utf8",
);
const addToChatWrapper = readFileSync(
  new URL("../components/AddToChatDialog.tsx", import.meta.url),
  "utf8",
);
const addToChatImpl = readFileSync(
  new URL("../components/chat/AddToChatDialog.tsx", import.meta.url),
  "utf8",
);

const SNIPPET = [
  "export function tambah(a: number, b: number) {",
  "  return a + b;",
  "}",
].join("\n");

/** Seleksi yang baris pertamanya berindentasi (kasus paling umum). */
const INDENTED = [
  "    export function tambah(a: number, b: number) {",
  "      return a + b;",
  "    }",
].join("\n");

const CANDIDATE = {
  path: "web/src/a.ts",
  startLine: 1,
  endLine: 3,
  text: SNIPPET,
};

describe("normalizeClipboardText", () => {
  it("menyamakan CRLF/CR jadi LF", () => {
    expect(normalizeClipboardText("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("membuang spasi di ujung baris dan newline di tepi", () => {
    expect(normalizeClipboardText("\n\nalas  \ntepi\t\n\n")).toBe("alas\ntepi");
  });
});

describe("matchSnippetCandidate", () => {
  it("mencocokkan teks yang sama walau clipboard memakai CRLF", () => {
    const matched = matchSnippetCandidate(`${SNIPPET.replace(/\n/g, "\r\n")}\r\n`, [CANDIDATE]);
    expect(matched).toEqual(CANDIDATE);
  });

  it("menolak teks lain, teks kosong, dan kandidat tanpa path/baris", () => {
    expect(matchSnippetCandidate("potongan lain", [CANDIDATE])).toBeNull();
    expect(matchSnippetCandidate("", [CANDIDATE])).toBeNull();
    expect(matchSnippetCandidate("   ", [CANDIDATE])).toBeNull();
    expect(matchSnippetCandidate(SNIPPET, [{ text: SNIPPET }])).toBeNull();
    expect(matchSnippetCandidate(SNIPPET, [])).toBeNull();
  });

  it("menolak seleksi yang terlalu besar", () => {
    const huge = "x".repeat(MAX_SNIPPET_CHARS + 1);
    expect(
      matchSnippetCandidate(huge, [{ ...CANDIDATE, text: huge }]),
    ).toBeNull();
  });

  it("mengurutkan rentang baris dan menormalkan path", () => {
    const matched = matchSnippetCandidate(SNIPPET, [
      { ...CANDIDATE, path: "  web/src/a.ts  ", startLine: 9, endLine: 4 },
    ]);
    expect(matched?.path).toBe("web/src/a.ts");
    expect(matched?.startLine).toBe(4);
    expect(matched?.endLine).toBe(9);
  });

  it("memprioritaskan seleksi dari editor yang fokus (split view)", () => {
    const matched = matchSnippetCandidate(SNIPPET, [
      { ...CANDIDATE, path: "web/src/lain.ts" },
      { ...CANDIDATE, path: "web/src/fokus.ts", focused: true },
    ]);
    expect(matched?.path).toBe("web/src/fokus.ts");
  });

  it("paste tetap ketat soal indentasi, ignoreIndent hanya untuk Cmd/Ctrl+L", () => {
    const indented = { ...CANDIDATE, text: INDENTED };
    // Clipboard selalu membawa indentasi asli → default (ketat) tetap dipakai.
    expect(matchSnippetCandidate(INDENTED.trim(), [indented])).toBeNull();
    expect(
      matchSnippetCandidate(INDENTED.trim(), [indented], { ignoreIndent: true })?.path,
    ).toBe("web/src/a.ts");
    // Teks yang benar-benar berbeda tetap ditolak.
    expect(
      matchSnippetCandidate("baris lain", [indented], { ignoreIndent: true }),
    ).toBeNull();
  });
});

describe("matchEditorSnippet", () => {
  it("memakai seleksi editor yang terdaftar", () => {
    const dispose = registerSelectionProvider(() => ({ ...CANDIDATE, focused: true }));
    try {
      expect(matchEditorSnippet(SNIPPET)).toEqual(CANDIDATE);
    } finally {
      dispose();
    }
    // Setelah provider dilepas, paste kembali mentah.
    expect(matchEditorSnippet(SNIPPET)).toBeNull();
  });

  it("mengabaikan provider tanpa path atau tanpa rentang baris", () => {
    const dispose = registerSelectionProvider(() => ({ text: SNIPPET }));
    try {
      expect(matchEditorSnippet(SNIPPET)).toBeNull();
    } finally {
      dispose();
    }
  });
});

describe("snippetLabel", () => {
  it("memakai rentang baris untuk seleksi lebih dari satu baris", () => {
    expect(snippetLabel({ path: "src/file-a.ts", startLine: 1, endLine: 10 })).toBe(
      "src/file-a.ts:1-10",
    );
  });

  it("memakai satu nomor baris untuk seleksi satu baris", () => {
    expect(snippetLabel({ path: "src/file-a.ts", startLine: 7, endLine: 7 })).toBe(
      "src/file-a.ts:7",
    );
  });
});

describe("insertSnippetToken", () => {
  it("menyisipkan token di caret tanpa merusak spasi", () => {
    const result = insertSnippetToken("jelaskan", 8, 8, "a.ts:1-10");

    expect(result.text).toBe("jelaskan a.ts:1-10");
    expect(result.caret).toBe(result.text.length);
  });

  it("tidak menambah spasi ganda dan memberi spasi sebelum teks lanjutan", () => {
    const result = insertSnippetToken("cek  dan perbaiki", 3, 5, "a.ts:2-4");

    expect(result.text).toBe("cek a.ts:2-4 dan perbaiki");
  });

  it("mengganti teks yang terseleksi dan membatasi indeks di luar batas", () => {
    expect(insertSnippetToken("halo dunia", 0, 4, "a.ts:1").text).toBe("a.ts:1 dunia");
    expect(insertSnippetToken("halo", 99, 120, "a.ts:1").text).toBe("halo a.ts:1");
  });
});

describe("planAutoAddToChat (Cmd/Ctrl+L tanpa dialog)", () => {
  it("mengubah seleksi editor jadi token ringkas", () => {
    const dispose = registerSelectionProvider(() => ({ ...CANDIDATE, focused: true }));
    try {
      const plan = planAutoAddToChat(SNIPPET);
      expect(plan?.token).toBe("web/src/a.ts:1-3");
      // Isi kode tetap ikut sebagai lampiran teks untuk model.
      expect(plan?.snippet.text).toBe(SNIPPET);
    } finally {
      dispose();
    }
  });

  it("memakai satu nomor baris untuk seleksi satu baris", () => {
    const dispose = registerSelectionProvider(() => ({
      ...CANDIDATE,
      startLine: 7,
      endLine: 7,
      text: "const x = 1;",
    }));
    try {
      expect(planAutoAddToChat("const x = 1;")?.token).toBe("web/src/a.ts:7");
    } finally {
      dispose();
    }
  });

  it("tetap cocok walau baris pertama kehilangan indentasi (App memangkas seleksi)", () => {
    const dispose = registerSelectionProvider(() => ({
      ...CANDIDATE,
      startLine: 4,
      endLine: 6,
      text: INDENTED,
      focused: true,
    }));
    try {
      const plan = planAutoAddToChat(INDENTED.trim());
      expect(plan?.token).toBe("web/src/a.ts:4-6");
      // Lampiran memakai teks editor apa adanya (indentasi utuh).
      expect(plan?.snippet.text).toBe(INDENTED);
    } finally {
      dispose();
    }
  });

  it("tidak mengambil alih seleksi tanpa path/rentang baris (dialog tetap dipakai)", () => {
    const dispose = registerSelectionProvider(() => ({ text: SNIPPET }));
    try {
      expect(planAutoAddToChat(SNIPPET)).toBeNull();
    } finally {
      dispose();
    }
    expect(planAutoAddToChat("teks lain yang tidak sedang diblok")).toBeNull();
    expect(planAutoAddToChat("")).toBeNull();
  });
});

describe("integrasi UI", () => {
  it("Monaco melaporkan path + rentang baris seleksi", () => {
    expect(monacoViewer).toContain("registerSelectionProvider");
    expect(monacoViewer).toContain("startLine: selection.startLineNumber");
    expect(monacoViewer).toContain("endLine: selection.endLineNumber");
    expect(monacoViewer).toContain("path,");
    // Multi-kursor tidak diringkas.
    expect(monacoViewer).toContain("selections.length !== 1");
    // Tidak lagi memakai API copy-listener yang sudah dihapus.
    expect(monacoViewer).not.toContain("rememberEditorSnippet");
  });

  it("composer chat menempel token ringkas + lampiran teks", () => {
    expect(chatSidebar).toContain('from "@/lib/editor-snippet"');
    expect(chatSidebar).toContain("matchEditorSnippet(event.clipboardData.getData");
    expect(chatSidebar).toContain("insertSnippetToken(input, start, end, label)");
    expect(chatSidebar).toContain("addSnippetAttachment(snippet)");
    expect(chatSidebar).toContain("event.preventDefault()");
    // Kode asli tetap ikut sebagai lampiran teks untuk model.
    expect(chatSidebar).toContain("data: snippet.text");
  });

  it("Shift+Paste tetap menempel teks mentah", () => {
    expect(chatSidebar).toContain("if (event.shiftKey) return;");
  });

  it("Cmd/Ctrl+L langsung menambah ke chat untuk seleksi editor", () => {
    // Seam-nya di lazy wrapper: App.tsx hanya mengirim seleksi aktif.
    expect(addToChatWrapper).toContain("planAutoAddToChat");
    expect(addToChatWrapper).toContain("requestChatOpen()");
    expect(addToChatWrapper).toContain("dispatchAddToChat({");
    // Token masuk ke composer lewat `prompt`, chip lampiran memakai label sama.
    expect(addToChatWrapper).toContain("prompt: plan.token");
    expect(addToChatWrapper).toContain("sourceLabel: plan.token");
    // Kode tetap sampai ke model.
    expect(addToChatWrapper).toContain("clipContext(plan.snippet.text)");
    // Tidak ada dialog yang dirender saat auto-add (fallback tetap `null`).
    expect(addToChatWrapper).toContain("if (plan) return null;");
    expect(addToChatWrapper).toContain("fallback={null}");
    // StrictMode aman: aksi yang sama tidak dikirim dua kali.
    expect(addToChatWrapper).toContain("lastKeyRef.current === key");
  });

  it("dialog manual tetap tersedia untuk seleksi tanpa path/baris", () => {
    expect(addToChatImpl).toContain("chat.addToChat.placeholder");
    expect(addToChatImpl).toContain("dispatchAddToChat({");
    expect(addToChatImpl).toContain("prompt: prompt.trim()");
  });
});
