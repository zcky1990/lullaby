import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";

/**
 * Guard fitur "salin jawaban" di chat.
 *
 * Pengguna tidak seharusnya perlu block-select lalu scroll untuk menyalin satu
 * jawaban panjang. Kontrak yang dijaga:
 * 1. `copyText` memakai `navigator.clipboard` dan punya fallback `execCommand`
 *    (WebView desktop / konteks non-secure), serta menolak teks kosong.
 * 2. Setiap pesan assistant menampilkan `CopyButton` yang menyalin `content`
 *    mentah (Markdown asli), bukan hasil render.
 * 3. Blok kode Markdown punya tombol salin sendiri (isi blok, bukan seluruh
 *    dokumen).
 */
const messageList = readFileSync(
  new URL("../components/chat/ChatMessageList.tsx", import.meta.url),
  "utf8",
);
const markdownView = readFileSync(
  new URL("../components/MarkdownView.tsx", import.meta.url),
  "utf8",
);
const copyButton = readFileSync(
  new URL("../components/chat/CopyButton.tsx", import.meta.url),
  "utf8",
);

/** jsdom tidak punya Clipboard API; tempel manual agar jalur utama teruji. */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
  vi.restoreAllMocks();
});

describe("copyText", () => {
  it("memakai navigator.clipboard bila tersedia", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    await expect(copyText("halo dunia")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("halo dunia");
  });

  it("jatuh ke execCommand saat clipboard API ditolak", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    stubClipboard(writeText);
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });

    await expect(copyText("halo")).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    // Textarea sementara tidak boleh tertinggal di DOM.
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("mengembalikan false untuk teks kosong tanpa menyentuh clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    await expect(copyText("   \n ")).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("UI salin jawaban", () => {
  it("pesan assistant punya tombol salin isi mentah", () => {
    expect(messageList).toContain('from "@/components/chat/CopyButton"');
    expect(messageList).toContain("<CopyButton");
    expect(messageList).toContain("text={content}");
    expect(messageList).toContain('t("chat.message.copy")');
  });

  it("blok kode Markdown bisa disalin tanpa block-select", () => {
    expect(markdownView).toContain('from "@/components/chat/CopyButton"');
    expect(markdownView).toContain("nodeText(props.node)");
    expect(markdownView).toContain('t("chat.message.copyCode")');
  });

  it("tombol memberi umpan balik dan tidak menyalin teks kosong", () => {
    expect(copyButton).toContain("copiedLabel");
    expect(copyButton).toContain("failedLabel");
    expect(copyButton).toContain("disabled={!text.trim()}");
  });
});
