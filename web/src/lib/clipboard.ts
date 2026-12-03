/**
 * Salin teks ke clipboard.
 *
 * `navigator.clipboard` hanya ada di secure context (https / localhost) dan
 * kadang ditolak di WebView desktop. Karena itu ada fallback
 * `document.execCommand("copy")` lewat textarea sementara supaya tombol
 * "Salin" tetap bekerja saat aplikasi dibuka dari `http://<host>` atau di
 * dalam window Deno desktop.
 *
 * Hasil `false` berarti teks kosong atau kedua jalur gagal; pemanggil yang
 * memutuskan umpan balik UI-nya.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!text.trim()) return false;

  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // jatuh ke fallback di bawah (permission ditolak / non-secure context)
    }
  }

  return legacyCopy(text);
}

/** Fallback textarea + `execCommand`, mengembalikan seleksi pengguna semula. */
function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;

  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.left = "-1000px";
  area.style.opacity = "0";

  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }

  area.remove();
  if (selection && previous) {
    selection.removeAllRanges();
    selection.addRange(previous);
  }
  return copied;
}
