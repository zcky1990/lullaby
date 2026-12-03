/**
 * Jembatan UI ↔ chat untuk aksi **Build** pada hasil Plan mode.
 *
 * Tombol plan ada di transkrip (`components/chat/PlanActions.tsx`, di dalam
 * `ChatMessageItem` yang di-`memo`), sedangkan kemampuan memulai run build ada
 * di `ChatSidebar` (state `mode`, provider, sesi, stream). Menambahkan callback
 * baru ke `ChatMessageItem` berarti closure baru per render untuk setiap pesan —
 * bertentangan dengan kontrak PERF-2.
 *
 * Jadi dipakai pola event yang sudah ada di project ini (`ADD_TO_CHAT_EVENT`,
 * `AUTO_BUILD_EVENT`, `REVIEW_EVENT`): transkrip hanya mengirim niat, sidebar
 * yang mengeksekusi.
 */

export const PLAN_BUILD_EVENT = "rnd:plan-build";

export interface PlanBuildDetail {
  /** Project aktif; sidebar mengabaikan event untuk project lain. */
  projectId: string;
  /** Id entri plan (diagnostik + guard dobel klik). */
  entryId: string;
  title: string;
  /** Isi plan mentah (Markdown) yang dikirim sebagai lampiran teks. */
  content: string;
}

export function dispatchPlanBuild(detail: PlanBuildDetail): void {
  window.dispatchEvent(new CustomEvent<PlanBuildDetail>(PLAN_BUILD_EVENT, { detail }));
}
