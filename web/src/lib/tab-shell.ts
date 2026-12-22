/**
 * Presentasi tab: ikon per jenis tab dan kelas pembungkus area konten.
 *
 * Sebelumnya keduanya tinggal di `TabsBar`/`App.tsx`. Karena split view
 * menampilkan **dua** area konten sekaligus, keduanya perlu dipakai juga oleh
 * `TabWorkspace`; modul murni ini menghindari duplikasi aturan.
 */

import type { ComponentType } from "react";
import {
  BookOpen,
  Clock,
  Eye,
  File as FileIcon,
  FileText,
  FlaskConical,
  GitBranch,
  MessagesSquare,
  GitCompare,
  LayoutGrid,
  Settings,
  SlidersHorizontal,
  Ticket,
  Workflow,
} from "lucide-react";
import { CurlIcon } from "@/components/CurlIcon";
import type { TabKind } from "@/components/TabsBar";

/** Jenis tab yang mengisi seluruh area dan mengatur scroll-nya sendiri. */
const FRAMED_KINDS: readonly TabKind[] = [
  "ticket",
  "settings",
  "global",
  "document",
  "file",
  // PREVIEW-09: tab browser memakai iframe/gambar penuh (tanpa padding shell).
  "preview",
  "review",
  "git",
  "workflow",
  "workflow-docs",
  "api",
  "cron",
  "cron-docs",
  // NEXT-14: panel Tests mengatur scroll daftar hasilnya sendiri.
  "tests",
  "sessions",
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

/** Ikon tab boleh ikon lucide **atau** SVG kustom (mis. `CurlIcon`). */
export type TabIcon = ComponentType<{ className?: string }>;

const TAB_ICONS: Record<TabKind, TabIcon> = {
  workspace: LayoutGrid,
  ticket: Ticket,
  settings: Settings,
  global: SlidersHorizontal,
  document: FileText,
  file: FileIcon,
  // Preview = "mata" (berbeda dari ikon file supaya mudah dibedakan di strip).
  preview: Eye,
  review: GitCompare,
  git: GitBranch,
  workflow: Workflow,
  "workflow-docs": BookOpen,
  // Menu API = HTTP client ala curl (bukan ikon server lagi).
  api: CurlIcon,
  cron: Clock,
  "cron-docs": BookOpen,
  tests: FlaskConical,
  sessions: MessagesSquare,
};

/** Ikon tab; fallback ke ikon file bila jenis baru belum terdaftar. */
export function tabIcon(kind: TabKind): TabIcon {
  return TAB_ICONS[kind] ?? FileIcon;
}
