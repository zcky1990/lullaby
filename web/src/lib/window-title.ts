/**
 * Teks judul jendela (LOCAL-C7E1A4).
 *
 * Dipakai dua tempat sekaligus supaya tidak pernah berbeda:
 * - `<span class="app-titlebar__title">` di `web/src/components/TitleBar.tsx`
 *   (judul yang dilihat user di title bar aplikasi),
 * - `document.title` + binding desktop `setWindowTitle`
 *   (`src/desktop/window.ts`), yaitu judul window native OS.
 *
 * Fungsi murni (tanpa React/DOM) supaya mudah dites dan tidak memaksa impor
 * komponen di unit test.
 */

/** Nama aplikasi saat tidak ada project yang dipilih. */
export const APP_NAME = "Lullaby";

/** Segmen path yang ditampilkan di title bar sebelum dipotong jadi "…/". */
export const DEFAULT_PATH_SEGMENTS = 2;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

/**
 * Judul yang tampil di title bar: nama project, atau nama aplikasi bila belum
 * ada project (mis. sesi baru sebelum `GET /api/projects/:id` selesai).
 */
export function titleText(projectName?: string | null): string {
  const name = clean(projectName);
  return name.length > 0 ? name : APP_NAME;
}

/**
 * Judul window native: `"<project> - Lullaby"`.
 *
 * Memakai `·`? Tidak — pemisah sengaja ASCII (`" - "`) supaya aman dibaca
 * window manager lama dan tidak bergantung encoding.
 */
export function documentTitle(projectName?: string | null): string {
  const name = clean(projectName);
  return name.length > 0 ? `${name} - ${APP_NAME}` : APP_NAME;
}

/**
 * Ringkas `workspace_path` agar tidak mendorong tombol keluar layar:
 * `/Users/me/Documents/personal-project/deno-app` → `…/personal-project/deno-app`.
 *
 * Path relatif/pendek dibiarkan apa adanya; path kosong → string kosong
 * (pemanggil tidak merender apa pun).
 */
export function compactPath(
  path: string | null | undefined,
  maxSegments: number = DEFAULT_PATH_SEGMENTS,
): string {
  const raw = clean(path);
  if (raw.length === 0) return "";

  const limit = Number.isFinite(maxSegments) && maxSegments > 0 ? Math.floor(maxSegments) : DEFAULT_PATH_SEGMENTS;
  const parts = raw.split(/[\\/]+/).filter((part) => part.length > 0);
  if (parts.length <= limit) return raw;

  return `…/${parts.slice(-limit).join("/")}`;
}
