export const AUTO_BUILD_EVENT = "rnd:auto-build";

export interface AutoBuildDetail {
  projectId: string;
  key: string;
  summary: string;
  description?: string;
  /**
   * NEXT-7: prompt siap pakai (mis. konteks komentar review PR / check-run CI
   * yang gagal). Bila diisi, sidebar memakainya apa adanya dan tidak menyusun
   * prompt dari `key`/`summary`/`description` (`buildAutoBuildPrompt`).
   */
  prompt?: string;
}

export function dispatchAutoBuild(detail: AutoBuildDetail): void {
  window.dispatchEvent(new CustomEvent<AutoBuildDetail>(AUTO_BUILD_EVENT, { detail }));
}
