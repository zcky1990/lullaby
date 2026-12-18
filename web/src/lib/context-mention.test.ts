import { describe, expect, it } from "vitest";
import {
  addMention,
  apiOptions,
  categoryOptions,
  detectMentionQuery,
  docOptions,
  fileOptions,
  fuzzyMatch,
  gitOptions,
  mentionChipLabel,
  mentionPrefixFor,
  problemsOptions,
  rankByFuzzy,
  replaceMentionToken,
  restoreMentions,
  ticketOptions,
  type ContextMention,
} from "./context-mention";

/**
 * Guard NEXT-3 (LOCAL-6EBB0E) — `@ Context Mention` di composer chat.
 *
 * Yang dijaga di sisi klien:
 * 1. `@` memicu popover, tetapi **tidak** di dalam blok kode / inline code / URL
 *    maupun email (`budi@example.com`).
 * 2. Token `@…` diganti rapi saat kategori/item dipilih (caret ikut pindah).
 * 3. Fuzzy `@file` mengutamakan path yang relevan.
 * 4. Chip ringkas punya label `@kind value` dan tidak duplikat.
 */
describe("detectMentionQuery", () => {
  it("memicu popover pemilih kategori saat baru mengetik `@`", () => {
    const result = detectMentionQuery("@");
    expect(result).toMatchObject({ active: true, kind: null, query: "", start: 0, end: 1 });
  });

  it("mengenali nama kategori tanpa titik dua", () => {
    expect(detectMentionQuery("lihat @file")).toMatchObject({
      active: true,
      kind: "file",
      query: "",
    });
  });

  it("mengenali `@kind:query`", () => {
    const result = detectMentionQuery("cek @file:src/server");
    expect(result).toMatchObject({ active: true, kind: "file", query: "src/server", start: 4 });
  });

  it("`@` tanpa kategori jadi query filter kategori", () => {
    expect(detectMentionQuery("pakai @ti")).toMatchObject({
      active: true,
      kind: null,
      query: "ti",
    });
  });

  it("tidak memicu popover di dalam blok kode berpagar", () => {
    const input = "contoh:\n```ts\nconst x = @file:a.ts\n```";
    expect(detectMentionQuery(input).active).toBe(false);
  });

  it("tidak memicu popover di dalam inline code", () => {
    expect(detectMentionQuery("nilai `a@file`").active).toBe(false);
  });

  it("tidak memicu popover di dalam URL atau email", () => {
    expect(detectMentionQuery("buka https://situs.com/@user").active).toBe(false);
    expect(detectMentionQuery("kirim ke budi@example.com").active).toBe(false);
  });

  it("kategori tidak dikenal tidak memicu popover", () => {
    expect(detectMentionQuery("@nope:abc").active).toBe(false);
  });

  it("token yang sudah selesai (ada spasi) tidak memicu popover", () => {
    expect(detectMentionQuery("@file:src/a.ts sudah").active).toBe(false);
  });

  it("kursor di tengah teks tetap dihitung dari posisi kursor", () => {
    const input = "awal @doc:plan.md akhir";
    const result = detectMentionQuery(input, "awal @doc".length);
    expect(result).toMatchObject({ active: true, kind: "doc", query: "" });
  });
});

describe("replaceMentionToken", () => {
  it("menyisipkan prefix kategori dan memindahkan caret", () => {
    const input = "lihat @fi";
    const token = detectMentionQuery(input);
    const result = replaceMentionToken(input, token.start, token.end, mentionPrefixFor("file"));
    expect(result).toEqual({ text: "lihat @file:", caret: "lihat @file:".length });
  });

  it("menghapus token saat item dipilih jadi chip", () => {
    const input = "cek @file:src/a.ts ya";
    const token = detectMentionQuery(input, "cek @file:src/a.ts".length);
    const result = replaceMentionToken(input, token.start, token.end, "");
    expect(result.text).toBe("cek ya");
    expect(result.caret).toBe("cek ".length);
  });
});

describe("fuzzy @file", () => {
  it("match berurutan menang atas match tersebar", () => {
    const files = [
      "src/xx-a-xx-b-xx-c.ts",
      "src/abc.ts",
      "docs/plan.md",
    ];
    const options = fileOptions(files, "abc");
    expect(options.map((option) => option.value)[0]).toBe("src/abc.ts");
    expect(options.map((option) => option.value)).not.toContain("docs/plan.md");
  });

  it("membuang item yang tidak cocok dan membatasi jumlah", () => {
    const files = Array.from({ length: 20 }, (_, index) => `src/file-${index}.ts`);
    expect(rankByFuzzy(files, "zzz", (path) => path)).toEqual([]);
    expect(rankByFuzzy(files, "src", (path) => path, 5)).toHaveLength(5);
  });

  it("query kosong mengembalikan urutan asli", () => {
    expect(fuzzyMatch("", "apa pun")).toEqual({ score: 0, indexes: [] });
    expect(rankByFuzzy(["a.ts", "b.ts"], "", (path) => path)).toEqual(["a.ts", "b.ts"]);
  });
});

describe("opsi per kategori", () => {
  it("kategori lengkap: file, doc, ticket, git, problems, api", () => {
    expect(categoryOptions("").map((option) => option.value)).toEqual([
      "file",
      "doc",
      "ticket",
      "git",
      "problems",
      "api",
    ]);
    expect(categoryOptions("do").map((option) => option.value)).toEqual(["doc"]);
  });

  it("dokumen membawa sumber dan nilai path/pageId", () => {
    const options = docOptions([
      { title: "Plan", path: "docs/plan.md", source: "local" },
      { title: "Spec", id: "page-1", source: "notion" },
    ], "spec");
    expect(options).toEqual([
      {
        kind: "doc",
        value: "page-1",
        label: "Spec",
        hint: "notion",
        source: "notion",
      },
    ]);
  });

  it("tiket lokal memakai localId sebagai nilai", () => {
    const options = ticketOptions([
      { key: "LOCAL-6EBB0E", summary: "Mention", localId: "uuid-1", source: "local" },
    ], "6ebb");
    expect(options[0]).toMatchObject({ kind: "ticket", value: "uuid-1", source: "local" });
  });

  it("request API memakai `<slug-koleksi>/<slug-request>`", () => {
    const options = apiOptions([
      {
        collection: "Backend",
        collectionSlug: "backend",
        slug: "get-user",
        name: "Get user",
        method: "get",
        url: "{{baseUrl}}/users/1",
      },
    ], "user");
    expect(options[0]).toMatchObject({
      kind: "api",
      value: "backend/get-user",
      label: "GET Get user",
    });
  });

  it("git hanya menawarkan diff dan branch", () => {
    expect(gitOptions("").map((option) => option.value)).toEqual(["diff", "branch"]);
    expect(gitOptions("br").map((option) => option.value)).toEqual(["branch"]);
  });

  it("problems menampilkan jumlah diagnostics", () => {
    expect(problemsOptions("", 3)[0]).toMatchObject({ kind: "problems", value: "" });
    expect(problemsOptions("", 3)[0]?.hint).toContain("3");
    expect(problemsOptions("zzz", 3)).toEqual([]);
  });
});

describe("chip mention", () => {
  const file: ContextMention = {
    id: "1",
    kind: "file",
    value: "src/a.ts",
    label: "src/a.ts",
  };

  it("label ringkas: `@kind value`", () => {
    expect(mentionChipLabel(file)).toBe("@file src/a.ts");
    expect(mentionChipLabel({ ...file, kind: "problems", value: "" })).toBe("@problems");
  });

  it("tidak menduplikasi mention yang sama", () => {
    const once = addMention([], file);
    expect(addMention(once, { ...file, id: "2" })).toBe(once);
    expect(addMention(once, { ...file, id: "3", value: "src/b.ts" })).toHaveLength(2);
  });

  it("memulihkan chip setelah kirim gagal tanpa duplikat", () => {
    const doc: ContextMention = {
      id: "d1",
      kind: "doc",
      value: "docs/plan.md",
      label: "Plan",
      source: "local",
    };
    // composer sudah punya chip yang sama → tidak digandakan
    expect(restoreMentions([file], [file, doc]).map(mentionChipLabel)).toEqual([
      "@file src/a.ts",
      "@doc docs/plan.md",
    ]);
    // composer sudah bersih → chip dari percobaan gagal muncul lagi
    expect(restoreMentions([], [{ ...doc, id: "d2" }])).toEqual([{ ...doc, id: "d2" }]);
  });
});
