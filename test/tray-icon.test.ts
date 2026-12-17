import { equal, ok } from "node:assert/strict";
import { applyMacStatusItemImage, writeMacTrayBmp } from "../src/desktop/tray-icon-mac.ts";
import { copyTrayPng, isSafeTrayPng } from "../src/desktop/tray-icon.ts";

function pngHeader(colorType: number, width = 22, height = 22, bitDepth = 8): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes[11] = 13;
  bytes.set([73, 72, 68, 82], 12);
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  bytes[24] = bitDepth;
  bytes[25] = colorType;
  return bytes;
}

Deno.test("tray icon: hanya PNG RGB/RGBA 8-bit yang aman untuk setIcon", async () => {
  equal(isSafeTrayPng(pngHeader(6)), true, "RGBA aman");
  equal(isSafeTrayPng(pngHeader(2)), true, "RGB aman");
  equal(isSafeTrayPng(pngHeader(3)), false, "indexed PNG bisa SIGBUS di macOS");
  equal(isSafeTrayPng(pngHeader(6, 22, 22, 16)), false, "16-bit ditolak");
  equal(isSafeTrayPng(new Uint8Array([1, 2, 3])), false);
  equal(isSafeTrayPng(await Deno.readFile("icons/tray-template.png")), true);
  equal(isSafeTrayPng(await Deno.readFile("icons/tray-dark.png")), true);
  equal(isSafeTrayPng(await Deno.readFile("icons/lullaby-512.png")), true);
});

Deno.test("tray icon: copyTrayPng membuat buffer mandiri", () => {
  const original = new Uint8Array([1, 2, 3, 4]);
  const copy = copyTrayPng(original);
  original[0] = 9;
  equal(copy[0], 1);
  equal(copy.byteLength, 4);
});

Deno.test("tray icon: window.ts menolak PNG yang tidak aman sebelum setIcon", () => {
  const source = Deno.readTextFileSync(new URL("../src/desktop/window.ts", import.meta.url));
  ok(source.includes("isSafeTrayPng"), "readFirstIcon harus memakai isSafeTrayPng");
  ok(source.includes("copyTrayPng"), "setIcon memakai salinan bytes yang dipegang proses");
  ok(
    source.includes('from "./tray-icon.ts"'),
    "helper ikon tray di-import dari modul murni",
  );
  ok(
    source.includes('from "./tray-icon-mac.ts"'),
    "ikon macOS dipasang lewat helper BMP/AppKit",
  );
  ok(
    source.includes("usesNativeMacTrayIcon()"),
    "macOS melewati Deno.Tray.setIcon PNG",
  );
});

Deno.test("tray icon mac: PNG tray dikonversi ke BMP 32-bit", async () => {
  if (Deno.build.os !== "darwin") return;
  const dir = await Deno.makeTempDir({ prefix: "lullaby-tray-bmp-" });
  try {
    const png = await Deno.readFile("icons/tray-template.png");
    const bmpPath = await writeMacTrayBmp(png, dir);
    ok(bmpPath, "sips harus menghasilkan BMP");
    const bmp = await Deno.readFile(bmpPath!);
    equal(bmp[0], 0x42);
    equal(bmp[1], 0x4d);
    equal(
      applyMacStatusItemImage(bmpPath!),
      false,
      "tanpa NSStatusBarWindow apply gagal, tidak crash",
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
