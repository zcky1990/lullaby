import { equal, ok } from "node:assert/strict";
import { join } from "node:path";
import { normalizePickTitle, startDirectoryFor } from "../src/desktop/dialogs.ts";

/**
 * Penjaga pemilih folder native (`src/desktop/dialogs.ts`).
 *
 * `pickDirectory()` membuka dialog OS (tidak bisa diuji di `deno test`), jadi
 * yang diuji adalah dua helper murni yang menyiapkan input dari webview:
 *
 * 1. `normalizePickTitle` — judul datang dari webview, jadi wajib satu baris,
 *    tanpa karakter kontrol, dan dibatasi panjangnya (judul aneh / sangat
 *    panjang bisa merusak dialog AppleScript/PowerShell).
 * 2. `startDirectoryFor` — folder awal hanya boleh dipakai bila benar-benar ada
 *    (kalau tidak, dialog OS gagal terbuka). Kasus umum: user mengetik path
 *    worktree yang belum dibuat → dialog dibuka di parent-nya.
 *
 * Wiring binding-nya sendiri dikunci dengan membaca sumber `window.ts` +
 * `web/src/lib/bindings.ts`.
 */

function readFile(rel: string): string {
  return Deno.readTextFileSync(new URL(rel, import.meta.url));
}

Deno.test("dialogs.ts: judul dialog dinormalisasi dari input webview", () => {
  equal(normalizePickTitle("Pilih folder worktree API"), "Pilih folder worktree API");
  equal(normalizePickTitle("  Pilih   folder  "), "Pilih folder");
  // Baris baru/tab/karakter kontrol diratakan jadi spasi (bukan dibuang) supaya
  // judul tidak menempel.
  equal(normalizePickTitle("Pilih\nfolder\tworktree"), "Pilih folder worktree");
  equal(normalizePickTitle(`a${String.fromCharCode(0)}b`), "a b");
  // Input bukan string / kosong → judul default, bukan judul kosong.
  equal(normalizePickTitle(undefined), "Pilih folder");
  equal(normalizePickTitle(null), "Pilih folder");
  equal(normalizePickTitle(42), "Pilih folder");
  equal(normalizePickTitle("   "), "Pilih folder");
  // Dibatasi supaya dialog OS tidak menerima judul raksasa.
  ok(normalizePickTitle("x".repeat(500)).length <= 120);
});

Deno.test("dialogs.ts: folder awal hanya dipakai bila direktori itu ada", async () => {
  const root = await Deno.makeTempDir({ prefix: "lullaby-pick-" });
  try {
    const existing = join(root, "worktrees");
    await Deno.mkdir(existing);
    const file = join(root, "note.txt");
    await Deno.writeTextFile(file, "x");

    // Direktori yang ada → dipakai apa adanya.
    equal(await startDirectoryFor(existing), existing);
    equal(await startDirectoryFor(`${existing}/`), `${existing}/`);
    // Path yang belum dibuat → parent-nya (kasus path worktree baru).
    equal(await startDirectoryFor(join(existing, "belum-ada")), existing);
    // Bukan direktori / tidak ada / bukan string → null (dialog pakai default OS).
    equal(await startDirectoryFor(file), root);
    equal(await startDirectoryFor(""), null);
    equal(await startDirectoryFor("   "), null);
    equal(await startDirectoryFor(null), null);
    equal(await startDirectoryFor(123), null);
    equal(await startDirectoryFor(join(root, "hilang", "lebih-dalam")), null);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test("window.ts: binding chooseDirectory meneruskan judul + folder awal", () => {
  const source = readFile("../src/desktop/window.ts");
  const block = source.split("win.bind(").slice(1)
    .map((part) => part.slice(0, 400))
    .find((part) => part.trimStart().startsWith('"chooseDirectory"'));
  ok(block, "binding chooseDirectory harus ada");
  ok(
    block.includes("(title: unknown, defaultPath: unknown)"),
    "handler harus menerima judul + folder awal dari webview",
  );
  ok(block.includes("pickDirectory(title, defaultPath)"), "keduanya diteruskan ke dialogs.ts");
  ok(
    !block.includes("pickDirectory()"),
    "memanggil pickDirectory() tanpa argumen membuang judul/folder awal",
  );
});

Deno.test("bindings.ts: klien webview mengirim judul + folder awal", () => {
  const source = readFile("../web/src/lib/bindings.ts");
  ok(
    source.includes(
      "chooseDirectory?: (title?: string, defaultPath?: string) => Promise<string | null>;",
    ),
    "tipe binding harus memuat dua argumen opsional",
  );
  ok(
    source.includes("bindings.chooseDirectory(title, defaultPath)"),
    "pembungkus harus meneruskan kedua argumen",
  );
  ok(
    source.includes('typeof getBindings()?.chooseDirectory === "function"'),
    "canPickDirectory dipakai tombol browse (disabled di browser biasa)",
  );
});
