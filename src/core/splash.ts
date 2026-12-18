/**
 * BG-12: splash window — umpan balik instan saat aplikasi dibuka.
 *
 * Sejak BG-5, membuka aplikasi desktop berarti men-spawn daemon (`--daemon`),
 * menunggu `instance.json` + `/api/health`, lalu baru membuat window thin
 * client (`main.ts`). Proses daemon butuh waktu (spawn runtime + `bootstrap()`
 * yang membuka SQLite/migrasi), sehingga sebelumnya tidak ada apa pun yang
 * terlihat di layar selama beberapa detik — terasa seperti aplikasi tidak
 * merespons.
 *
 * Modul ini hanya menyediakan URL `data:` berisi halaman splash ringan (tanpa
 * aset/jaringan) yang dimuat window thin client **sebelum** daemon siap. Begitu
 * instance hidup, window yang sama dinavigasi ke `http://127.0.0.1:<port>/`
 * milik daemon, jadi tidak ada window kedua yang perlu dibuat/dibuang.
 *
 * Murni (tanpa API desktop/DB) supaya bisa diuji lewat `deno test` biasa.
 */

/** Judul window splash (sama dengan `APP_NAME` di lapisan desktop). */
export const STARTUP_SPLASH_TITLE = "Lullaby";

/** Halaman splash: tema gelap/terang mengikuti preferensi sistem. */
export function startupSplashHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${STARTUP_SPLASH_TITLE}</title>
<style>
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    background: #0b0f19;
    color: #e5e7eb;
    font: 500 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    user-select: none;
  }
  .wrap { display: flex; flex-direction: column; align-items: center; gap: 14px; }
  .spinner {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 3px solid rgba(229, 231, 235, 0.16);
    border-top-color: #8b9cf7;
    animation: spin 0.9s linear infinite;
  }
  .name {
    font-size: 11px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    opacity: 0.75;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-color-scheme: light) {
    body { background: #f8fafc; color: #0f172a; }
    .spinner { border-color: rgba(15, 23, 42, 0.14); border-top-color: #4f5bd5; }
  }
</style>
</head>
<body>
  <div class="wrap">
    <div class="spinner" role="progressbar" aria-label="Memuat"></div>
    <div class="name">${STARTUP_SPLASH_TITLE}</div>
  </div>
</body>
</html>`;
}

/** URL `data:` siap pakai untuk `createSecondaryWindow({ url })`. */
export function startupSplashUrl(): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(startupSplashHtml())}`;
}
