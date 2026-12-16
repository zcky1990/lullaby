import { ok } from "node:assert/strict";

/**
 * Penjaga sumber `src/desktop/window.ts` untuk BG-4 (notifikasi akhir run).
 *
 * `window.ts` tidak bisa diuji fungsional (`Deno.BrowserWindow` hanya ada di
 * runtime desktop), jadi invariant-nya dikunci lewat pembacaan sumber:
 *
 * - lapisan desktop harus **melaporkan** window tersembunyi/terlihat ke
 *   `src/server/chat/background.ts` (`setWindowHidden`), karena `finish-notify`
 *   memakai `shouldNotifyRunEnd()` untuk memutuskan mengirim notifikasi;
 * - pelaporan wajib ada di ketiga jalan: `parkWindow`, `backgroundWindow`
 *   (true) dan `showWindow` (false).
 */
function readWindowSource(): string {
  return Deno.readTextFileSync(new URL("../src/desktop/window.ts", import.meta.url));
}

Deno.test("window.ts: melaporkan window tersembunyi ke lapisan server (BG-4)", () => {
  const source = readWindowSource();
  ok(
    source.includes("setWindowHidden"),
    "window.ts harus mengimpor + memanggil setWindowHidden dari chat/background.ts",
  );
  ok(
    /from "\.\.\/server\/chat\/background\.ts"/.test(source),
    "pelaporan lewat modul kebijakan yang sama (tidak lewat SQLite)",
  );

  const hiddenCalls = source.match(/setWindowHidden\(true\)/g) ?? [];
  ok(
    hiddenCalls.length >= 3,
    `parkWindow + backgroundWindow harus melapor true, ditemukan ${hiddenCalls.length}`,
  );
  ok(
    (source.match(/setWindowHidden\(false\)/g) ?? []).length >= 1,
    "showWindow harus melapor false supaya window terlihat tidak mengirim notifikasi",
  );

  const parkStart = source.indexOf("function parkWindow");
  ok(parkStart > 0, "parkWindow harus ada");
  ok(
    source.slice(parkStart, parkStart + 700).includes("setWindowHidden(true)"),
    "parkWindow wajib melapor tersembunyi",
  );

  const backgroundStart = source.indexOf("function backgroundWindow");
  ok(backgroundStart > 0, "backgroundWindow harus ada");
  ok(
    source.slice(backgroundStart, backgroundStart + 600).includes("setWindowHidden(true)"),
    "backgroundWindow (hide ke tray) wajib melapor tersembunyi",
  );

  const showStart = source.indexOf("function showWindow");
  ok(showStart > 0, "showWindow harus ada");
  ok(
    source.slice(showStart, showStart + 700).includes("setWindowHidden(false)"),
    "showWindow wajib melapor terlihat lagi",
  );
});
