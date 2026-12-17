/**
 * Kontrak data daftar workflow untuk permukaan tray.
 *
 * Dipakai popover panel tray (`/panel/sessions`, komponen
 * `web/src/components/TrayWorkflowList.tsx`) lewat `GET /api/tray/workflows`:
 * panel tidak punya akses DB, jadi daemon/server yang menyusun daftarnya
 * (`src/server/tray-workflows.ts`).
 *
 * Modul **murni** (tanpa DB, jaringan, atau `Deno.BrowserWindow`) supaya aman
 * di-import dari modul server maupun dari `deno test` tanpa `--desktop`.
 */

/** Parameter workflow yang ditampilkan di dialog params tray. */
export interface TrayWorkflowParam {
  name: string;
  type?: string;
  default?: string;
  description?: string;
}

export interface TrayWorkflowItem {
  projectId: string;
  slug: string;
  name: string;
  params: TrayWorkflowParam[];
  /**
   * `true` = workflow punya parameter, jadi tray wajib membuka dialog params
   * dulu sebelum menjalankan (`POST /api/projects/:id/workflows/:slug/run`).
   */
  requiresParams: boolean;
}

export interface TrayWorkflowGroup {
  projectId: string;
  name: string;
  workflows: TrayWorkflowItem[];
}

/** `true` bila workflow harus diisi params-nya lewat dialog sebelum dijalankan. */
export function trayWorkflowNeedsParams(
  item: { params?: readonly TrayWorkflowParam[] } | null | undefined,
): boolean {
  return (item?.params?.length ?? 0) > 0;
}
