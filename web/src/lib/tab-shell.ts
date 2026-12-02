/**
 * Presentasi tab: ikon per jenis tab dan kelas pembungkus area konten.
 *
 * Sebelumnya keduanya tinggal di `TabsBar`/`App.tsx`. Karena split view
 * menampilkan **dua** area konten sekaligus, keduanya perlu dipakai juga oleh
 * `TabWorkspace`; modul murni ini menghindari duplikasi aturan.
 */

import {
  BookOpen,
  Clock,
  File as FileIcon,
  FileText,
  GitBranch,
  GitCompare,
  LayoutGrid,
  Server,
  Settings,
  SlidersHorizontal,
  Ticket,
  Workflow,
} from "lucide-react";
import type { TabKind } from "@/components/TabsBar";

/** Jenis tab yang mengisi seluruh area dan mengatur scroll-nya sendiri. */
const FRAMED_KINDS: readonly TabKind[] = [
  "ticket",
  "settings",
  "global",
  "document",
  "file",
  "review",
  "git",
  "workflow",
  "workflow-docs",
  "api",
  "cron",
  "cron-docs",
];

/**
 * `workspace` adalah satu-satunya tab yang dirender sebagai halaman yang
 * di-scroll shell (`overflow-y-auto p-6`); sisanya mengurus scroll sendiri.
 */
export function isFramedTabKind(kind: TabKind | undefined | null): boolean {
  return !!kind && FRAMED_KINDS.includes(kind);
}

/** Kelas pembungkus konten tab (dipakai pane utama dan pane split). */
export function tabContentClass(kind: TabKind | undefined | null): string {
  return isFramedTabKind(kind)
    ? "min-h-0 min-w-0 flex-1 overflow-hidden"
    : "min-h-0 min-w-0 flex-1 overflow-y-auto p-6";
}

const TAB_ICONS: Record<TabKind, typeof FileIcon> = {
  workspace: LayoutGrid,
  ticket: Ticket,
  settings: Settings,
  global: SlidersHorizontal,
  document: FileText,
  file: FileIcon,
  review: GitCompare,
  git: GitBranch,
  workflow: Workflow,
  "workflow-docs": BookOpen,
  api: Server,
  cron: Clock,
  "cron-docs": BookOpen,
};

/** Ikon tab; fallback ke ikon file bila jenis baru belum terdaftar. */
export function tabIcon(kind: TabKind): typeof FileIcon {
  return TAB_ICONS[kind] ?? FileIcon;
}
