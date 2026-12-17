/**
 * Ikon tray macOS tanpa `Deno.Tray.setIcon`.
 *
 * Di Deno 2.9.8 / macOS 26, `setIcon` men-decode PNG lewat ImageIO di proses
 * laufey dan bisa `SIGBUS` (daemon maupun thin client). BMP 32-bit lewat
 * `NSImage initWithContentsOfFile:` aman, lalu gambar dipasang ke
 * `NSStatusBarButton` milik `NSStatusBar.items`.
 */

const LIBOBJC = "/usr/lib/libobjc.A.dylib";
const TRAY_ICON_POINTS = 22;
const APPLY_ATTEMPTS = 40;
const APPLY_DELAY_MS = 50;

type ObjcPtr = Deno.PointerValue;

let retainedImage: ObjcPtr = null;
let lastBmpPath: string | null = null;

function cstr(value: string): Uint8Array {
  return new TextEncoder().encode(`${value}\0`);
}

function isBmp(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadObjc() {
  const clsLib = Deno.dlopen(LIBOBJC, {
    objc_getClass: { parameters: ["buffer"], result: "pointer" },
    sel_registerName: { parameters: ["buffer"], result: "pointer" },
  });
  const msg0 = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer"], result: "pointer" },
  });
  const msg1 = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer", "pointer"], result: "pointer" },
  });
  const msgU = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer"], result: "usize" },
  });
  const msgPtr = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer", "usize"], result: "pointer" },
  });
  const msgSel = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer", "pointer"], result: "u8" },
  });
  const msgSize = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer", "f64", "f64"], result: "void" },
  });
  const msgBool = Deno.dlopen(LIBOBJC, {
    objc_msgSend: { parameters: ["pointer", "pointer", "u8"], result: "void" },
  });
  return { clsLib, msg0, msg1, msgU, msgPtr, msgSel, msgSize, msgBool };
}

let objc: ReturnType<typeof loadObjc> | null = null;

function runtime(): ReturnType<typeof loadObjc> | null {
  if (Deno.build.os !== "darwin") return null;
  if (objc) return objc;
  try {
    objc = loadObjc();
    return objc;
  } catch {
    return null;
  }
}

function cls(api: ReturnType<typeof loadObjc>, name: string): ObjcPtr {
  return api.clsLib.symbols.objc_getClass(cstr(name));
}

function sel(api: ReturnType<typeof loadObjc>, name: string): ObjcPtr {
  return api.clsLib.symbols.sel_registerName(cstr(name));
}

function send0(api: ReturnType<typeof loadObjc>, obj: ObjcPtr, name: string): ObjcPtr {
  return api.msg0.symbols.objc_msgSend(obj, sel(api, name));
}

function send1(
  api: ReturnType<typeof loadObjc>,
  obj: ObjcPtr,
  name: string,
  arg: ObjcPtr,
): ObjcPtr {
  return api.msg1.symbols.objc_msgSend(obj, sel(api, name), arg);
}

function responds(api: ReturnType<typeof loadObjc>, obj: ObjcPtr, name: string): boolean {
  return api.msgSel.symbols.objc_msgSend(obj, sel(api, "respondsToSelector:"), sel(api, name)) !==
    0;
}

function nsstring(api: ReturnType<typeof loadObjc>, value: string): ObjcPtr {
  const raw = cstr(value);
  return send1(api, cls(api, "NSString"), "stringWithUTF8String:", Deno.UnsafePointer.of(raw));
}

function loadImage(api: ReturnType<typeof loadObjc>, path: string): ObjcPtr {
  const allocated = send0(api, cls(api, "NSImage"), "alloc");
  const image = send1(api, allocated, "initWithContentsOfFile:", nsstring(api, path));
  if (!image) return null;
  api.msgSize.symbols.objc_msgSend(
    image,
    sel(api, "setSize:"),
    TRAY_ICON_POINTS,
    TRAY_ICON_POINTS,
  );
  api.msgBool.symbols.objc_msgSend(image, sel(api, "setTemplate:"), 0);
  return image;
}

function statusButtons(api: ReturnType<typeof loadObjc>): ObjcPtr[] {
  const buttons: ObjcPtr[] = [];
  const bar = send0(api, cls(api, "NSStatusBar"), "systemStatusBar");
  if (!bar || !responds(api, bar, "valueForKey:")) return buttons;
  const items = send1(api, bar, "valueForKey:", nsstring(api, "items"));
  if (!items || !responds(api, items, "count") || !responds(api, items, "pointerAtIndex:")) {
    return buttons;
  }
  const count = Number(api.msgU.symbols.objc_msgSend(items, sel(api, "count")));
  for (let i = 0; i < count; i++) {
    const item = api.msgPtr.symbols.objc_msgSend(items, sel(api, "pointerAtIndex:"), BigInt(i));
    if (!item) continue;
    if (responds(api, item, "button")) {
      const button = send0(api, item, "button");
      if (button && responds(api, button, "setImage:")) buttons.push(button);
      continue;
    }
    if (responds(api, item, "setImage:")) buttons.push(item);
  }
  return buttons;
}

export function usesNativeMacTrayIcon(): boolean {
  return Deno.build.os === "darwin";
}

export async function writeMacTrayBmp(
  pngBytes: Uint8Array,
  destDir: string,
): Promise<string | null> {
  if (Deno.build.os !== "darwin") return null;
  try {
    await Deno.mkdir(destDir, { recursive: true });
    const pngPath = `${destDir}/tray-icon.png`;
    const bmpPath = `${destDir}/tray-icon.bmp`;
    await Deno.writeFile(pngPath, pngBytes);
    const converted = await new Deno.Command("/usr/bin/sips", {
      args: ["-s", "format", "bmp", pngPath, "--out", bmpPath],
      stdout: "null",
      stderr: "null",
    }).output();
    if (!converted.success) return null;
    const bmp = await Deno.readFile(bmpPath);
    return isBmp(bmp) ? bmpPath : null;
  } catch {
    return null;
  }
}

export function applyMacStatusItemImage(path: string): boolean {
  const api = runtime();
  if (!api) return false;
  try {
    const image = lastBmpPath === path && retainedImage ? retainedImage : loadImage(api, path);
    if (!image) return false;
    retainedImage = image;
    lastBmpPath = path;
    const buttons = statusButtons(api);
    if (buttons.length === 0) return false;
    for (const button of buttons) send1(api, button, "setImage:", image);
    return true;
  } catch {
    return false;
  }
}

export async function applyMacTrayIcon(pngBytes: Uint8Array, destDir: string): Promise<boolean> {
  if (!usesNativeMacTrayIcon()) return false;
  const bmpPath = await writeMacTrayBmp(pngBytes, destDir);
  if (!bmpPath) return false;
  for (let attempt = 0; attempt < APPLY_ATTEMPTS; attempt++) {
    if (applyMacStatusItemImage(bmpPath)) return true;
    await delay(APPLY_DELAY_MS);
  }
  return false;
}
