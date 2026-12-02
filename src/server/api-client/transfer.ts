/**
 * Pemindahan isi collection **antar lokasi git** (scope `worktree` ↔ `workspace`).
 *
 * Wizard Setup Git boleh dijalankan ulang pada collection yang sudah mode git
 * (tombol "Pengaturan collection"), termasuk untuk mengubah scope. Tanpa langkah
 * ini, collection baru akan di-scaffold kosong dan request lama "hilang" dari
 * panel (padahal masih ada di folder/worktree lama).
 *
 * Aturan:
 * - hanya dipakai bila lokasi **berubah** dan folder tujuan baru di-scaffold,
 * - file yang rusak (`invalid`) dilewati (tidak menyalin sampah),
 * - secret tetap tidak pernah ditulis (store-git hanya menyimpan non-secret).
 */
import * as gitStore from "./store-git.ts";
import type { ApiCollection } from "./types.ts";

export interface CopyResult {
  requests: number;
  environments: number;
}

/** Salin request + environment dari satu collection git ke collection git lain. */
export async function copyGitCollection(
  from: ApiCollection,
  to: ApiCollection,
): Promise<CopyResult> {
  if (!from.worktreePath || !to.worktreePath) return { requests: 0, environments: 0 };
  if (from.worktreePath === to.worktreePath) return { requests: 0, environments: 0 };

  let requests = 0;
  const existing = await gitStore.listRequests(from).catch(() => []);
  for (const request of existing) {
    if (request.invalid) continue;
    await gitStore.createRequest(to, {
      name: request.name,
      slug: request.slug.includes("/") ? request.slug.split("/").pop() : request.slug,
      folder: request.folder,
      method: request.method as Parameters<typeof gitStore.createRequest>[1]["method"],
      url: request.url,
      headers: request.headers,
      query: request.query,
      body: request.body,
      auth: request.auth,
      docs: request.docs,
    });
    requests += 1;
  }

  const environments = await gitStore.getEnvironments(from).catch(() => []);
  if (environments.length > 0) {
    await gitStore.saveEnvironments(
      to,
      environments.map((environment) => ({
        name: environment.name,
        variables: environment.variables,
        isDefault: environment.isDefault,
      })),
    );
  }

  return { requests, environments: environments.length };
}
