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
 * - request yang **sudah ada dan identik** di tujuan dilewati — scaffold tujuan
 *   sudah membawa contoh `users/get-user.json`, jadi menyalin contoh yang sama
 *   hanya akan menghasilkan duplikat `users/get-user-2.json`,
 * - secret tetap tidak pernah ditulis (store-git hanya menyimpan non-secret).
 */
import * as gitStore from "./store-git.ts";
import type { ApiCollection, ApiRequestRecord } from "./types.ts";

export interface CopyResult {
  requests: number;
  environments: number;
}

/** Isi request yang menentukan "sama" (tanpa `rev`/`sortOrder` yang lokal). */
function requestFingerprint(request: ApiRequestRecord): string {
  return JSON.stringify({
    name: request.name,
    method: request.method,
    url: request.url,
    headers: request.headers,
    query: request.query,
    body: request.body,
    auth: request.auth,
    docs: request.docs,
  });
}

/** Salin request + environment dari satu collection git ke collection git lain. */
export async function copyGitCollection(
  from: ApiCollection,
  to: ApiCollection,
): Promise<CopyResult> {
  if (!from.worktreePath || !to.worktreePath) return { requests: 0, environments: 0 };
  if (from.worktreePath === to.worktreePath) return { requests: 0, environments: 0 };

  const destination = (await gitStore.listRequests(to).catch(() => []))
    .filter((request) => !request.invalid);
  const destinationBySlug = new Map(destination.map((request) => [request.slug, request]));

  let requests = 0;
  const existing = await gitStore.listRequests(from).catch(() => []);
  for (const request of existing) {
    if (request.invalid) continue;
    const twin = destinationBySlug.get(request.slug);
    if (twin && requestFingerprint(twin) === requestFingerprint(request)) continue;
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
