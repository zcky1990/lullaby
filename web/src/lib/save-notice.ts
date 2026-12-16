/**
 * Notifikasi ringan saat menyimpan (VSX-4).
 *
 * Save tidak boleh diblokir hanya karena format gagal, jadi pesannya cukup
 * toast kecil yang hilang sendiri. Aplikasi belum punya toast provider, jadi
 * elemen DOM-nya dibuat di sini (inline style, tanpa kelas Tailwind) supaya
 * tidak perlu menambah render di shell `App.tsx`.
 */

const NOTICE_ID = "rnd-save-notice";
const NOTICE_TIMEOUT_MS = 4000;

let hideTimer: ReturnType<typeof setTimeout> | null = null;

export function notifySaveNotice(message: string): void {
  if (typeof document === "undefined" || !message) return;
  let element = document.getElementById(NOTICE_ID);
  if (!element) {
    element = document.createElement("div");
    element.id = NOTICE_ID;
    element.setAttribute("role", "status");
    element.setAttribute("aria-live", "polite");
    element.style.cssText = [
      "position:fixed",
      "right:16px",
      "bottom:40px",
      "z-index:60",
      "max-width:320px",
      "padding:8px 12px",
      "border-radius:8px",
      "font-size:12px",
      "line-height:1.4",
      "color:var(--popover-foreground, inherit)",
      "background:var(--popover, Canvas)",
      "border:1px solid var(--border, transparent)",
      "box-shadow:0 8px 24px rgb(0 0 0 / 0.18)",
      "pointer-events:none",
    ].join(";");
    document.body.appendChild(element);
  }
  element.textContent = message;
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = null;
    element?.remove();
  }, NOTICE_TIMEOUT_MS);
}

/** Dipakai test supaya toast tidak menumpuk antar kasus. */
export function resetSaveNotice(): void {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (typeof document !== "undefined") {
    document.getElementById(NOTICE_ID)?.remove();
  }
}
