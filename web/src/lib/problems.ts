import { useSyncExternalStore } from "react";

/**
 * VSX-2 (LOCAL-7A4B5E) — Problems panel.
 *
 * Diagnostics Monaco (layanan TypeScript, JSON/CSS/HTML bawaan, dan LSP lewat
 * `monaco-lsp-bridge`) sebenarnya sudah muncul sebagai squiggle inline. Modul
 * ini mengumpulkannya jadi daftar yang bisa dijelajahi:
 *
 *   1. `normalizeMarkers` (murni) — `IMarker[]` Monaco → `Problem[]` dengan
 *      path relatif workspace, severity, baris, kolom, pesan, sumber.
 *   2. Store eksternal (`useSyncExternalStore`) supaya hitungan di StatusBar
 *      dan daftar di panel tidak memicu render komponen lain — khususnya
 *      transkrip chat.
 *   3. `ensureProblemMarkersSubscription` — satu listener global
 *      `monaco.editor.onDidChangeMarkers` (dipanggil dari `MonacoViewer` saat
 *      editor pertama mount) yang menelan seluruh marker lintas model lewat
 *      `monaco.editor.getModelMarkers({})`.
 *   4. Bus kecil `requestOpenProblem` / `subscribeOpenProblem` untuk membuka
 *      file di baris terkait; handler-nya tinggal di `useEditorTabs` (pemilik
 *      state tab) karena panel tidak memegang `openFile` milik shell.
 *
 * Guard: `web/src/lib/problems.test.ts` (normalisasi) dan
 * `web/src/lib/problems-panel-lazy.test.ts` (batas lazy + tidak menyentuh chat).
 */

export type ProblemSeverity = "error" | "warning" | "info" | "hint";

export interface Problem {
  /** Path relatif workspace (seformat dengan tab `file:` / Explorer). */
  path: string;
  severity: ProblemSeverity;
  /** 1-based, sama seperti `IMarker.startLineNumber`. */
  line: number;
  /** 1-based, sama seperti `IMarker.startColumn`. */
  column: number;
  message: string;
  source?: string;
}

export interface ProblemGroup {
  path: string;
  problems: Problem[];
}

export interface ProblemCounts {
  errors: number;
  warnings: number;
  total: number;
}

/** Bentuk minimal `monaco.editor.IMarker` yang dipakai normalisasi. */
export interface MonacoMarkerLike {
  severity: number;
  message: string;
  startLineNumber: number;
  startColumn: number;
  source?: string;
  resource?: { path?: string; scheme?: string } | null;
}

const SEVERITY_RANK: Record<ProblemSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  hint: 3,
};

/** Skema model yang bukan file workspace (mis. model internal Monaco). */
const IGNORED_SCHEMES = new Set(["inmemory", "untitled", "walkthrough"]);

/** `MarkerSeverity`: Hint 1 · Info 2 · Warning 4 · Error 8. */
export function severityFromMonaco(severity: number): ProblemSeverity {
  if (severity === 8) return "error";
  if (severity === 4) return "warning";
  if (severity === 2) return "info";
  return "hint";
}

function slashes(value: string): string {
  return value.replace(/\\/g, "/");
}

/**
 * URI model Monaco → path relatif workspace.
 *
 * Dua bentuk URI yang muncul di editor ini:
 * - tanpa LSP, model dibuat dari path relatif: `Uri.parse("src/a.ts")` →
 *   `path === "/src/a.ts"` (Monaco menambah satu slash di depan);
 * - dengan LSP, model memakai `fileUri(absolutePath)` → `path` absolut yang
 *   diawali root workspace.
 * Keduanya dinormalkan ke path relatif yang sama supaya masalah dari kedua
 * sumber tergabung di satu grup file.
 */
export function problemPathFromUri(
  uri: { path?: string; scheme?: string } | null | undefined,
  workspacePath?: string | null,
): string {
  let raw = slashes(uri?.path ?? "");
  if (!raw) return "";
  if (raw.startsWith("/")) raw = raw.slice(1);
  const root = slashes(workspacePath ?? "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (root && raw.startsWith(`${root}/`)) return raw.slice(root.length + 1);
  return raw;
}

function compareProblems(a: Problem, b: Problem): number {
  const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (bySeverity !== 0) return bySeverity;
  if (a.path !== b.path) return a.path.localeCompare(b.path);
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return a.message.localeCompare(b.message);
}

/**
 * `IMarker[]` lintas model → daftar `Problem` terurut (error dulu, lalu
 * warning/info/hint; di dalamnya per file → baris → kolom).
 */
export function normalizeMarkers(
  markers: readonly MonacoMarkerLike[],
  options: { workspacePath?: string | null } = {},
): Problem[] {
  const problems: Problem[] = [];
  for (const marker of markers) {
    const scheme = marker.resource?.scheme ?? "";
    if (scheme && IGNORED_SCHEMES.has(scheme)) continue;
    const message = (marker.message ?? "").trim();
    if (!message) continue;
    const path = problemPathFromUri(marker.resource, options.workspacePath);
    if (!path) continue;
    const source = marker.source?.trim();
    problems.push({
      path,
      severity: severityFromMonaco(marker.severity),
      line: marker.startLineNumber > 0 ? marker.startLineNumber : 1,
      column: marker.startColumn > 0 ? marker.startColumn : 1,
      message,
      ...(source ? { source } : {}),
    });
  }
  return problems.sort(compareProblems);
}

/** Kelompokkan per file dengan urutan file sesuai kemunculan pertama. */
export function groupProblems(problems: readonly Problem[]): ProblemGroup[] {
  const groups = new Map<string, Problem[]>();
  for (const problem of problems) {
    const list = groups.get(problem.path);
    if (list) list.push(problem);
    else groups.set(problem.path, [problem]);
  }
  return [...groups.entries()].map(([path, items]) => ({ path, problems: items }));
}

/** Hitungan untuk status bar (`⊗ n  ⚠ n`). */
export function countProblems(problems: readonly Problem[]): ProblemCounts {
  let errors = 0;
  let warnings = 0;
  for (const problem of problems) {
    if (problem.severity === "error") errors += 1;
    else if (problem.severity === "warning") warnings += 1;
  }
  return { errors, warnings, total: problems.length };
}

function sameProblems(a: readonly Problem[], b: readonly Problem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.path !== right.path ||
      left.severity !== right.severity ||
      left.line !== right.line ||
      left.column !== right.column ||
      left.message !== right.message ||
      left.source !== right.source
    ) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Store daftar masalah (eksternal: hanya komponen yang berlangganan dirender).
// ---------------------------------------------------------------------------
let snapshot: Problem[] = [];
const problemListeners = new Set<() => void>();

export function getProblems(): Problem[] {
  return snapshot;
}

export function subscribeProblems(listener: () => void): () => void {
  problemListeners.add(listener);
  return () => {
    problemListeners.delete(listener);
  };
}

/**
 * Ganti daftar masalah. Snapshot dengan isi sama **tidak** diteruskan ke
 * subscriber: `onDidChangeMarkers` bisa terpanggil berkali-kali untuk marker
 * yang sama (mis. saat mengetik), dan itu tidak boleh memicu render.
 */
export function setProblems(next: Problem[]): void {
  const value = [...next].sort(compareProblems);
  if (sameProblems(snapshot, value)) return;
  snapshot = value;
  for (const listener of [...problemListeners]) listener();
}

export function useProblems(): Problem[] {
  return useSyncExternalStore(subscribeProblems, getProblems, getProblems);
}

// ---------------------------------------------------------------------------
// Visibilitas panel. Dipakai menu ActivityBar, status bar, dan `Ctrl+Shift+M`
// tanpa perlu meneruskan state lewat shell (`App.tsx`).
// ---------------------------------------------------------------------------
let panelOpen = false;
const panelListeners = new Set<() => void>();

export function isProblemsPanelOpen(): boolean {
  return panelOpen;
}

export function subscribeProblemsPanel(listener: () => void): () => void {
  panelListeners.add(listener);
  return () => {
    panelListeners.delete(listener);
  };
}

export function setProblemsPanelOpen(open: boolean): void {
  if (panelOpen === open) return;
  panelOpen = open;
  for (const listener of [...panelListeners]) listener();
}

export function toggleProblemsPanel(): void {
  setProblemsPanelOpen(!panelOpen);
}

export function useProblemsPanelOpen(): boolean {
  return useSyncExternalStore(
    subscribeProblemsPanel,
    isProblemsPanelOpen,
    isProblemsPanelOpen,
  );
}

// ---------------------------------------------------------------------------
// Navigasi: klik item di panel → buka file di baris terkait.
// ---------------------------------------------------------------------------
export interface ProblemTarget {
  path: string;
  line: number;
}

const OPEN_PROBLEM_EVENT = "rnd:problem-open";

/**
 * Panel tidak memegang `openFile` milik shell (alasannya sama dengan
 * `lib/tab-menu.ts`: `App.tsx` > 50.000 karakter sehingga tidak bisa ditulis
 * ulang lewat tool). Permintaan diteruskan ke `useEditorTabs`.
 */
export function requestOpenProblem(target: ProblemTarget): void {
  window.dispatchEvent(
    new CustomEvent<ProblemTarget>(OPEN_PROBLEM_EVENT, { detail: target }),
  );
}

export function subscribeOpenProblem(
  handler: (target: ProblemTarget) => void,
): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ProblemTarget>).detail;
    if (detail?.path) handler(detail);
  };
  window.addEventListener(OPEN_PROBLEM_EVENT, listener);
  return () => window.removeEventListener(OPEN_PROBLEM_EVENT, listener);
}

// ---------------------------------------------------------------------------
// Sumber data: marker Monaco lintas model.
// ---------------------------------------------------------------------------
interface MonacoMarkerSource {
  editor?: {
    onDidChangeMarkers?: (listener: () => void) => { dispose(): void };
    getModelMarkers?: (filter: Record<string, never>) => readonly MonacoMarkerLike[];
  };
}

let markersSubscribed = false;

/**
 * Pasang listener marker global (sekali saja). Dipanggil dari `MonacoViewer`
 * lewat `onMount`, jadi modul inti Monaco tetap tidak ikut chunk utama —
 * file ini tidak mengimpor `monaco-editor`, hanya menerima API-nya.
 *
 * `getWorkspacePath` dibaca ulang setiap refresh supaya path relatif ikut
 * menyesuaikan project yang sedang dibuka.
 */
export function ensureProblemMarkersSubscription(
  monacoApi: unknown,
  getWorkspacePath: () => string | null | undefined,
): void {
  if (markersSubscribed) return;
  const editor = (monacoApi as MonacoMarkerSource | null | undefined)?.editor;
  const onDidChangeMarkers = editor?.onDidChangeMarkers;
  const getModelMarkers = editor?.getModelMarkers;
  if (!onDidChangeMarkers || !getModelMarkers) return;
  markersSubscribed = true;
  const refresh = () => {
    try {
      setProblems(
        normalizeMarkers(getModelMarkers({}), {
          workspacePath: getWorkspacePath() ?? undefined,
        }),
      );
    } catch {
      // Bentuk marker yang sedang berubah tidak boleh mematikan panel.
    }
  };
  onDidChangeMarkers(refresh);
  refresh();
}
