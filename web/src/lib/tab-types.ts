/**
 * Tipe tab editor.
 *
 * Sebelumnya `TabKind`/`EditorTab` tinggal di `web/src/components/TabsBar.tsx`.
 * Setelah split view memakai model **editor group** (seperti VS Code), tipe ini
 * dipakai tiga modul (`TabsBar`, `TabStrip`, `TabWorkspace`) dan hook state.
 * Menaruhnya di modul murni mencegah import melingkar
 * (`TabsBar` → `TabStrip` → `TabsBar`) sekaligus membuat `tab-groups.ts` bisa
 * mengimpor tipe ini tanpa menyentuh React.
 *
 * `TabsBar` tetap menge-*re-export* kedua tipe ini, jadi import lama
 * (`import type { EditorTab } from "@/components/TabsBar"`) tetap valid.
 */

export type TabKind =
  | "workspace"
  | "ticket"
  | "settings"
  | "global"
  | "document"
  | "file"
  | "preview"
  | "review"
  | "git"
  | "workflow"
  | "workflow-docs"
  | "api"
  | "cron"
  | "cron-docs"
  | "tests"
  | "sessions";

export interface EditorTab {
  id: string;
  kind: TabKind;
  title: string;
  ref?: string;
  loading?: boolean;
  error?: string;
  content?: string;
  binary?: boolean;
  size?: number;
  source?: "local" | "docmost" | "notion" | "confluence";
  syncStatus?: "local" | "synced" | "error";
  syncTarget?: "docmost" | "notion" | "confluence";
  pageId?: string;
  preview?: boolean;
  /**
   * PREVIEW-09: path yang ditampilkan sebagai **browser**.
   *
   * Pada tab `preview` field ini wajib (sumber kebenaran path, lihat
   * `preview-tab.ts#previewSourcePath`). Pada tab `file` field ini menandai
   * bahwa tab source itu punya pasangan preview, sehingga satu tab bisa
   * menampilkan source + browser saat split view dibuka.
   */
  previewPath?: string;
  dirty?: boolean;
  /** VSX-3: file berubah di disk sementara tab punya edit (jangan ditimpa). */
  conflict?: boolean;
  line?: number;
  /** Menu API: collection & request yang dibuka tab ini (LOCAL-CE1CE6). */
  apiCollectionId?: string;
  apiSlug?: string;
}
