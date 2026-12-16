/**
 * VSX-3 (LOCAL-E5D7FC): auto-reload tab file saat file berubah di disk.
 *
 * Backend (`src/server/fs-watch.ts`) mem-publish event SSE `workspace.fs`
 * berisi `{ projectId, dirs, paths }`. `dirs` dipakai Explorer, `paths` dipakai
 * tab editor (`useEditorTabs`): file yang sedang dibuka di-fetch ulang isinya.
 *
 * Aturan aman (mirip VS Code):
 * - tab **tidak** dirty → isi model Monaco diganti isi baru dari disk;
 * - tab **dirty** → hanya ditandai konflik (banner + tombol Muat ulang /
 *   Biarkan). Edit user tidak pernah ditimpa;
 * - isi baru sama dengan isi model → abaikan (termasuk event akibat simpan
 *   dari aplikasi sendiri, yang juga sudah di-suppress di server).
 *
 * Semua keputusan ada di helper murni di bawah supaya bisa diuji tanpa Monaco.
 */

import { normalizeDirtyPath } from "@/lib/dirty-paths";

/** Aksi yang perlu dilakukan sebuah tab file atas perubahan di disk. */
export type FileDiskAction = "reload" | "conflict" | "ignore";

function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:\//.test(path);
}

/**
 * Apakah `tabPath` termasuk file yang berubah (`paths` dari event).
 *
 * `paths` dari server selalu relatif, sedangkan `tab.ref` bisa relatif atau
 * absolut (mis. dibuka dari chat). Karena itu dicocokkan persis bila
 * bentuknya sama, dan lewat suffix `/<relatif>` bila satu sisi absolut.
 */
export function isChangedFile(
  tabPath: string | null | undefined,
  changedPaths: readonly string[] | null | undefined,
): boolean {
  const key = normalizeDirtyPath(tabPath);
  if (!key) return false;
  const keyAbsolute = isAbsolutePath(key);
  for (const raw of changedPaths ?? []) {
    const changed = normalizeDirtyPath(raw);
    if (!changed) continue;
    if (changed === key) return true;
    if (isAbsolutePath(changed) === keyAbsolute) continue;
    const longer = keyAbsolute ? key : changed;
    const shorter = keyAbsolute ? changed : key;
    if (longer.endsWith(`/${shorter}`)) return true;
  }
  return false;
}

export interface FileDiskDecisionInput {
  /** Path tab (`tab.ref ?? tab.title`). */
  tabPath?: string | null;
  /** `paths` dari event `workspace.fs`. */
  changedPaths?: readonly string[] | null;
  /** Tab punya edit yang belum disimpan. */
  dirty?: boolean;
  /** Tab masih memuat isi pertama / file biner / error. */
  loading?: boolean;
  binary?: boolean;
  hasError?: boolean;
  /** Isi model editor sekarang. */
  currentContent?: string;
  /**
   * Isi terbaru dari disk. `undefined` = belum di-fetch → tab bersih tidak
   * di-reload (lebih baik tidak melakukan apa-apa daripada menebak).
   */
  nextContent?: string;
}

/**
 * Tentukan aksi untuk satu tab file.
 *
 * `conflict` **tidak pernah** berarti menimpa isi: pemanggil hanya boleh
 * menandai tab sebagai konflik. `reload` hanya untuk tab yang tidak dirty.
 */
export function decideFileDiskAction(input: FileDiskDecisionInput): FileDiskAction {
  const path = normalizeDirtyPath(input.tabPath);
  if (!path) return "ignore";
  if (input.loading || input.binary || input.hasError) return "ignore";
  if (!isChangedFile(path, input.changedPaths)) return "ignore";
  // Isi dari disk sama dengan isi model → tidak ada yang perlu dilakukan.
  if (input.nextContent !== undefined && input.nextContent === input.currentContent) {
    return "ignore";
  }
  // Guard dirty: edit user tidak pernah ditimpa, hanya diberi tanda konflik.
  if (input.dirty) return "conflict";
  if (input.nextContent === undefined) return "ignore";
  return "reload";
}
