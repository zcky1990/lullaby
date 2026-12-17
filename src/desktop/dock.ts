/**
 * `Deno.dock` (Deno 2.9 desktop): badge, bounce, visibilitas, menu, dan event
 * `reopen` — bagian `tray_and_dock` yang belum dipakai (BG-8).
 *
 * Docs: <https://docs.deno.com/runtime/desktop/tray_and_dock/> (salinan
 * vendored: `.agents/skills/deno-desktop/references/tray_and_dock.md`).
 *
 * Modul ini **murni** (tanpa `Deno.BrowserWindow`) supaya bisa di-import dari
 * `src/desktop/window.ts` **dan** dari lapisan server (`finish-notify.ts`)
 * tanpa menarik tipe desktop. Semua akses memakai cast longgar + `typeof` +
 * `try/catch`: `Deno.dock` bisa tidak ada di type lib `deno check --desktop`
 * yang terpasang (kelas error `TS2694`, lihat tabel kendala di
 * `docs/features/desktop-window.md`) maupun di runtime non-desktop
 * (`deno run` / `deno test`), dan di sana setiap helper hanya `false`/no-op.
 *
 * Efeknya lintas platform (docs): badge/bounce/`setVisible`/`reopen` berlaku di
 * macOS dan Windows (Linux: badge jadi prefix judul window, bounce jadi
 * urgency hint), sedangkan `setMenu` + `menuclick` hanya macOS. Operasi yang
 * tidak didukung bersifat no-op, bukan melempar.
 */

/** Detail event `reopen` (macOS): apakah app masih punya window terlihat. */
export type DockReopenDetail = {
  id?: string;
  hasVisibleWindows?: boolean;
};

/** Bagian `Deno.dock` yang dipakai di sini, sengaja longgar. */
export type DockApi = {
  setBadge?: (text: string | null) => void;
  bounce?: (critical?: boolean) => void;
  setVisible?: (visible: boolean) => void;
  setMenu?: (items: unknown[] | null) => void;
  addEventListener?: (
    type: string,
    listener: (event: { detail?: DockReopenDetail }) => void,
  ) => void;
};

/** `Deno.dock` atau `null` bila runtime/type lib tidak menyediakannya. */
export function dockApi(): DockApi | null {
  try {
    const dock = (Deno as unknown as { dock?: unknown }).dock;
    return dock && typeof dock === "object" ? (dock as DockApi) : null;
  } catch {
    return null;
  }
}

/** `Deno.dock` tersedia di proses ini (desktop + type lib yang mendukung). */
export function hasDock(): boolean {
  return dockApi() !== null;
}

/** macOS: `false` mengeluarkan app dari Dock/Cmd-Tab (pola tray-only app). */
export function setDockVisible(visible: boolean): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.setVisible !== "function") return false;
  try {
    dock.setVisible(visible);
    return true;
  } catch {
    return false;
  }
}

/**
 * Teks badge ikon Dock/taskbar; `null` menghapusnya.
 *
 * macOS merender `setBadge(null)` sebagai teks literal `"null"` (badge merah
 * berisi "null"), jadi kosongkan dengan string kosong.
 */
export function setDockBadge(text: string | null): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.setBadge !== "function") return false;
  try {
    dock.setBadge(text ?? "");
    return true;
  } catch {
    return false;
  }
}

/** `critical = true` = bounce terus-menerus sampai app difokuskan. */
export function bounceDock(critical = false): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.bounce !== "function") return false;
  try {
    dock.bounce(critical);
    return true;
  } catch {
    return false;
  }
}

/** Menu klik-kanan ikon Dock (macOS); `null` melepasnya. */
export function setDockMenu(items: unknown[] | null): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.setMenu !== "function") return false;
  try {
    dock.setMenu(items);
    return true;
  } catch {
    return false;
  }
}

/** Pasang handler `menuclick` untuk menu Dock (bentuk item sama dengan tray). */
export function installDockMenu(action: (id?: string) => void): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.addEventListener !== "function") return false;
  try {
    dock.addEventListener("menuclick", (event) => {
      try {
        action(event?.detail?.id);
      } catch {
        // error handler tidak boleh lolos ke event loop native
      }
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * macOS: klik ikon Dock saat tidak ada window terlihat memicu `reopen`, dan
 * perilaku bawaan "tampilkan window tersembunyi terakhir" **ditelan** runtime —
 * jadi handler ini wajib dipasang kalau window bisa di-hide ke tray.
 */
export function onDockReopen(listener: (detail: DockReopenDetail) => void): boolean {
  const dock = dockApi();
  if (!dock || typeof dock.addEventListener !== "function") return false;
  try {
    dock.addEventListener("reopen", (event) => {
      try {
        listener(event?.detail ?? {});
      } catch {
        // error handler tidak boleh lolos ke event loop native
      }
    });
    return true;
  } catch {
    return false;
  }
}
