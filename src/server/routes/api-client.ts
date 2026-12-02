/**
 * Handler REST Menu API + matcher tunggal untuk `src/server/router.ts`
 * (LOCAL-5EC259).
 *
 * Semua handler murni: validasi `XInput.safeParse(await readJson(req))`,
 * dispatch berdasarkan `collection.storage` ke `store-local.ts` atau
 * `store-git.ts`, error domain `ApiClientError` → JSON `{ error, message }`.
 *
 * Registrasi di router sengaja **satu titik**: `matchApiClientRoute()` dipanggil
 * sebelum fallthrough `not_found`, tetap di belakang gate auth `/api/*`.
 */
import {
  ApiCollectionInput,
  ApiCollectionSetupInput,
  ApiCollectionUpdateInput,
  ApiEnvironmentsInput,
  ApiGitBranchInput,
  ApiGitCommitInput,
  ApiImportPostmanInput,
  ApiMigrateInput,
  ApiReorderInput,
  ApiRequestInput,
  ApiRequestUpdateInput,
  ApiSendInput,
} from "../../config/schema-api.ts";
import { join } from "node:path";
import { checkGitRepository } from "../../integrations/git.ts";
import { worktreePrune, worktreeRemove } from "../../integrations/git-worktree.ts";
import { isPathInside } from "../../fs/paths-root.ts";
import { json, readJson } from "../http.ts";
import { applyPostman, previewPostman } from "../api-client/import-postman.ts";
import { sendApiRequest } from "../api-client/send.ts";
import { isDiscardableSharedFolder, normalizeGitSource } from "../api-client/git-scope.ts";
import { copyGitCollection } from "../api-client/transfer.ts";
import {
  checkoutCollectionBranch,
  collectionGitStatus,
  commitCollection,
  listCollectionBranches,
  migrate,
  preflight,
  pushCollection,
  repairCollection,
  setupGit,
} from "../api-client/setup.ts";
import * as local from "../api-client/store-local.ts";
import * as gitStore from "../api-client/store-git.ts";
import { ApiClientError, type ApiCollection } from "../api-client/types.ts";

function errorResponse(error: unknown): Response {
  if (error instanceof ApiClientError) {
    return json(
      { error: error.code, message: error.message, details: error.details },
      error.status,
    );
  }
  const message = (error as Error)?.message ?? "unknown_error";
  return json({ error: "api_client_error", message }, 400);
}

function invalid(issues: unknown): Response {
  return json({ error: "invalid_input", issues }, 400);
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Ambil collection milik project; 404 bila tidak ada (lihat `ApiClientError`). */
async function collectionFor(projectId: string, collectionId: string): Promise<ApiCollection> {
  return await local.requireCollection(projectId, collectionId);
}

/**
 * Buang file collection dari disk (keputusan #8). Dipakai saat collection
 * dihapus: dulu worktree bisa tertinggal bila migrasi ke lokal gagal di tengah.
 *
 * Tiga bentuk lokasi:
 * - `clone` → repo sendiri di luar project: hapus foldernya (bukan worktree),
 * - `workspace` → **hanya** folder collection di dalam workspace yang dihapus
 *   (wajib berisi `api-collection.json` sebagai bukti milik aplikasi),
 * - `worktree` → `worktree remove` + `prune` di repo project.
 */
async function discardWorktree(collection: ApiCollection): Promise<void> {
  const worktreePath = collection.worktreePath;
  if (!worktreePath) return;

  if (normalizeGitSource(collection.gitSource) === "clone") {
    const isRepo = await Deno.stat(join(worktreePath, ".git"))
      .then((stat) => stat.isDirectory() || stat.isFile)
      .catch(() => false);
    if (isRepo) await Deno.remove(worktreePath, { recursive: true }).catch(() => {});
    return;
  }

  if (collection.gitScope === "workspace") {
    const repoRoot = collection.repoRoot;
    if (!isDiscardableSharedFolder(repoRoot, worktreePath)) return;
    if (!repoRoot || !isPathInside(repoRoot, worktreePath)) return;
    const meta = await Deno.stat(join(worktreePath, "api-collection.json"))
      .then((stat) => stat.isFile)
      .catch(() => false);
    if (!meta) return;
    await Deno.remove(worktreePath, { recursive: true }).catch(() => {});
    return;
  }

  if (collection.repoRoot) {
    await worktreeRemove(collection.repoRoot, worktreePath).catch(() => {});
    await worktreePrune(collection.repoRoot).catch(() => {});
  }
  // `worktree remove` gagal bila folder sudah dihapus manual → bersihkan sisa.
  const exists = await Deno.stat(worktreePath).then((stat) => stat.isDirectory).catch(() => false);
  if (exists) await Deno.remove(worktreePath, { recursive: true }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export async function listCollectionsHandler(projectId: string): Promise<Response> {
  const collections = await local.listCollections(projectId);
  return json({ collections });
}

export async function createCollectionHandler(
  projectId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiCollectionInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const collection = await local.createCollection(projectId, parsed.data);
  return json({ collection }, 201);
}

export async function getCollectionHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const [requests, environments] = await Promise.all([
    collection.storage === "git"
      ? gitStore.listRequests(collection).catch(() => [])
      : local.listRequests(collection.id),
    collection.storage === "git"
      ? gitStore.getEnvironments(collection).catch(() => [])
      : local.getEnvironments(collection.id),
  ]);
  return json({ collection, requests, environments });
}

export async function updateCollectionHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiCollectionUpdateInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const collection = await local.updateCollection(projectId, collectionId, parsed.data);
  return json({ collection });
}

export async function deleteCollectionHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  if (collection.storage === "git") {
    // Simpan isi folder/worktree ke SQLite bila masih bisa dibaca, lalu
    // **pastikan** tidak ada sisa folder di disk walau impor tadi gagal.
    await migrate(projectId, collectionId, "local").catch(() => null);
    await discardWorktree(collection);
  }
  await local.deleteCollection(projectId, collectionId);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Git lifecycle
// ---------------------------------------------------------------------------

export async function setupGitPreflightHandler(
  projectId: string,
  collectionId: string,
  url: URL,
): Promise<Response> {
  const report = await preflight(projectId, collectionId, {
    branch: url.searchParams.get("branch") ?? undefined,
    worktreePath: url.searchParams.get("worktreePath") ?? undefined,
    gitScope: url.searchParams.get("gitScope") ?? undefined,
    folder: url.searchParams.get("folder") ?? undefined,
    gitSource: url.searchParams.get("gitSource") ?? undefined,
    cloneUrl: url.searchParams.get("cloneUrl") ?? undefined,
    cloneProtocol: url.searchParams.get("cloneProtocol") ?? undefined,
  });
  const workspace = report.workspace
    ? await checkGitRepository(report.workspace).catch(() => null)
    : null;
  return json({ preflight: report, workspace: workspace ?? undefined });
}

/**
 * Setup/ubah lokasi git collection.
 *
 * Bila collection **sudah mode git** dan lokasinya berpindah (mis. ganti scope
 * `worktree` ↔ `workspace`), isi collection lama disalin ke lokasi baru supaya
 * request tidak "hilang" dari panel. Pindah ke sumber `clone` tidak menyalin:
 * isi repo hasil clone milik remote, bukan milik lokasi lama.
 */
export async function setupGitHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiCollectionSetupInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const before = await collectionFor(projectId, collectionId);
  const result = await setupGit(projectId, collectionId, parsed.data);
  let copied: { requests: number; environments: number } | null = null;
  const moved = !!before.worktreePath && before.worktreePath !== result.worktreePath;
  if (
    before.storage === "git" && moved && !result.adopted && result.gitSource !== "clone"
  ) {
    copied = await copyGitCollection(before, result.collection).catch(() => null);
  }
  return json({ ...result, copied });
}

export async function migrateHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiMigrateInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const result = await migrate(
    projectId,
    collectionId,
    parsed.data.to,
    parsed.data.setup ?? {},
  );
  return json(result);
}

export async function gitStatusHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  return json({ status: await collectionGitStatus(projectId, collectionId) });
}

export async function gitCommitHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiGitCommitInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  return json({ result: await commitCollection(projectId, collectionId, parsed.data.message) });
}

export async function gitPushHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  return json({ result: await pushCollection(projectId, collectionId) });
}

export async function gitRepairHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  return json({ result: await repairCollection(projectId, collectionId) });
}

/** Daftar branch collection (untuk tombol ganti branch di panel API). */
export async function gitBranchesHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  return json({ branches: await listCollectionBranches(projectId, collectionId) });
}

/** Pindah / buat branch baru pada worktree/clone collection. */
export async function gitBranchHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiGitBranchInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const result = await checkoutCollectionBranch(
    projectId,
    collectionId,
    parsed.data.name,
    parsed.data.create,
  );
  return json({ result });
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export async function listRequestsHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const requests = collection.storage === "git"
    ? await gitStore.listRequests(collection)
    : await local.listRequests(collection.id);
  return json({ requests, storage: collection.storage });
}

export async function createRequestHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const parsed = ApiRequestInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const request = collection.storage === "git"
    ? await gitStore.createRequest(collection, parsed.data)
    : await local.createRequest(collection.id, parsed.data);
  return json({ request }, 201);
}

export async function getRequestHandler(
  projectId: string,
  collectionId: string,
  slug: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const request = collection.storage === "git"
    ? await gitStore.getRequest(collection, slug)
    : await local.getRequest(collection.id, slug);
  return json({ request });
}

export async function updateRequestHandler(
  projectId: string,
  collectionId: string,
  slug: string,
  req: Request,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const body = await readJson(req);
  const parsed = ApiRequestUpdateInput.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const request = collection.storage === "git"
    ? await gitStore.updateRequest(collection, slug, parsed.data)
    : await local.updateRequest(collection.id, slug, parsed.data);
  return json({ request });
}

export async function deleteRequestHandler(
  projectId: string,
  collectionId: string,
  slug: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  if (collection.storage === "git") await gitStore.deleteRequest(collection, slug);
  else await local.deleteRequest(collection.id, slug);
  return json({ ok: true });
}

export async function reorderRequestsHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const parsed = ApiReorderInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  if (collection.storage === "git") {
    await gitStore.reorderRequests(collection, parsed.data.order);
  } else {
    await local.reorderRequests(collection.id, parsed.data.order);
  }
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------

export async function listEnvironmentsHandler(
  projectId: string,
  collectionId: string,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const environments = collection.storage === "git"
    ? await gitStore.getEnvironments(collection)
    : await local.getEnvironments(collection.id);
  return json({ environments, storage: collection.storage });
}

export async function saveEnvironmentsHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const parsed = ApiEnvironmentsInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const environments = collection.storage === "git"
    ? await gitStore.saveEnvironments(collection, parsed.data.environments)
    : await local.saveEnvironments(collection.id, parsed.data.environments);
  return json({ environments });
}

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

export async function sendHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const collection = await collectionFor(projectId, collectionId);
  const parsed = ApiSendInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const variables = collection.storage === "git"
    ? await gitStore.resolveVariables(collection, parsed.data.environmentId)
    : await local.resolveVariables(collection.id, parsed.data.environmentId);
  const result = await sendApiRequest(parsed.data, {
    allowLocalhost: collection.allowLocalhost,
    variables,
  });
  // Response transien: tidak dipersist, tidak di-log (bisa memuat data sensitif).
  return json({ response: result });
}

// ---------------------------------------------------------------------------
// Import Postman
// ---------------------------------------------------------------------------

/** Bentuk pratinjau yang aman dikirim ke klien (tanpa isi file). */
function importPreviewPayload(preview: ReturnType<typeof previewPostman>) {
  return {
    collections: preview.collections.map((item) => ({
      name: item.name,
      requests: item.requests.length,
      folders: item.folders,
      unsupported: item.unsupported,
    })),
    environments: preview.environments.map((item) => ({
      name: item.name,
      variables: item.variables.length,
    })),
    requestCount: preview.requestCount,
    folderCount: preview.folderCount,
    environmentCount: preview.environmentCount,
    unsupported: preview.unsupported,
    errors: preview.errors,
  };
}

export async function importPostmanHandler(
  projectId: string,
  collectionId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiImportPostmanInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const payloads = [
    ...(parsed.data.payload ? [parsed.data.payload] : []),
    ...(parsed.data.payloads ?? []),
  ];
  if (payloads.length === 0) {
    return json({ error: "invalid_input", message: "Payload Postman wajib diisi." }, 400);
  }
  const preview = previewPostman(payloads);
  if (parsed.data.mode === "preview") {
    return json({ preview: importPreviewPayload(preview) });
  }
  const result = await applyPostman(projectId, collectionId, preview);
  return json(result);
}

/**
 * Import ke collection **baru** (dipakai dialog: target "collection baru").
 *
 * Penting: mode `preview` **tidak menulis apa pun** (dulu membuat collection
 * sementara lalu menghapusnya — bisa meninggalkan collection kosong).
 */
export async function importPostmanNewCollectionHandler(
  projectId: string,
  req: Request,
): Promise<Response> {
  const parsed = ApiImportPostmanInput.safeParse(await readJson(req));
  if (!parsed.success) return invalid(parsed.error.issues);
  const payloads = [
    ...(parsed.data.payload ? [parsed.data.payload] : []),
    ...(parsed.data.payloads ?? []),
  ];
  if (payloads.length === 0) {
    return json({ error: "invalid_input", message: "Payload Postman wajib diisi." }, 400);
  }
  const preview = previewPostman(payloads);
  const name = parsed.data.name?.trim() ||
    preview.collections[0]?.name ||
    preview.environments[0]?.name ||
    "Imported API";
  if (parsed.data.mode === "preview") {
    return json({ suggestedName: name, preview: importPreviewPayload(preview) });
  }
  if (parsed.data.storage !== "local") {
    throw new ApiClientError(
      400,
      "git_error",
      "Import hanya bisa ke collection lokal. Import dulu, lalu jalankan Setup Git " +
        "untuk memindahkannya ke worktree git atau ke git project.",
    );
  }
  const collection = await local.createCollection(projectId, {
    name,
    storage: "local",
    allowLocalhost: false,
  });
  const result = await applyPostman(projectId, collection.id, preview);
  return json({ ...result, collection: result.collection });
}

// ---------------------------------------------------------------------------
// Matcher
// ---------------------------------------------------------------------------

const BASE = "/api/projects/([^/]+)/api-collections";

interface Match {
  regex: RegExp;
  /** Boleh sinkron atau async; matcher selalu `await` hasilnya. */
  handler: (
    params: string[],
    req: Request,
    url: URL,
  ) => Response | Promise<Response> | null;
}

const ROUTES: Match[] = [
  {
    regex: new RegExp(`^${BASE}$`),
    handler: (params, req) => {
      if (req.method === "GET") return listCollectionsHandler(params[0]);
      if (req.method === "POST") return createCollectionHandler(params[0], req);
      return null;
    },
  },
  {
    regex: new RegExp(`^${BASE}/import$`),
    handler: (params, req) =>
      req.method === "POST" ? importPostmanNewCollectionHandler(params[0], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)$`),
    handler: (params, req) => {
      const [projectId, collectionId] = params;
      if (req.method === "GET") return getCollectionHandler(projectId, collectionId);
      if (req.method === "PUT" || req.method === "PATCH") {
        return updateCollectionHandler(projectId, collectionId, req);
      }
      if (req.method === "DELETE") return deleteCollectionHandler(projectId, collectionId);
      return null;
    },
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/preflight$`),
    handler: (params, req, url) =>
      req.method === "GET" ? setupGitPreflightHandler(params[0], params[1], url) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/setup-git$`),
    handler: (params, req) =>
      req.method === "POST" ? setupGitHandler(params[0], params[1], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/migrate$`),
    handler: (params, req) =>
      req.method === "POST" ? migrateHandler(params[0], params[1], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-status$`),
    handler: (params, req) => req.method === "GET" ? gitStatusHandler(params[0], params[1]) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-commit$`),
    handler: (params, req) =>
      req.method === "POST" ? gitCommitHandler(params[0], params[1], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-push$`),
    handler: (params, req) => req.method === "POST" ? gitPushHandler(params[0], params[1]) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-repair$`),
    handler: (params, req) => req.method === "POST" ? gitRepairHandler(params[0], params[1]) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-branches$`),
    handler: (params, req) =>
      req.method === "GET" ? gitBranchesHandler(params[0], params[1]) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/git-branch$`),
    handler: (params, req) =>
      req.method === "POST" ? gitBranchHandler(params[0], params[1], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/requests$`),
    handler: (params, req) => {
      if (req.method === "GET") return listRequestsHandler(params[0], params[1]);
      if (req.method === "POST") return createRequestHandler(params[0], params[1], req);
      if (req.method === "PUT") return reorderRequestsHandler(params[0], params[1], req);
      return null;
    },
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/requests/(.+)$`),
    handler: (params, req) => {
      const [projectId, collectionId, rawSlug] = params;
      const slug = decodeSegment(rawSlug);
      if (slug.includes("..")) {
        return json({ error: "invalid_input", message: "Slug tidak valid." }, 400);
      }
      if (req.method === "GET") return getRequestHandler(projectId, collectionId, slug);
      if (req.method === "PUT" || req.method === "PATCH") {
        return updateRequestHandler(projectId, collectionId, slug, req);
      }
      if (req.method === "DELETE") return deleteRequestHandler(projectId, collectionId, slug);
      return null;
    },
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/environments$`),
    handler: (params, req) => {
      if (req.method === "GET") return listEnvironmentsHandler(params[0], params[1]);
      if (req.method === "PUT" || req.method === "POST") {
        return saveEnvironmentsHandler(params[0], params[1], req);
      }
      return null;
    },
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/send$`),
    handler: (params, req) => req.method === "POST" ? sendHandler(params[0], params[1], req) : null,
  },
  {
    regex: new RegExp(`^${BASE}/([^/]+)/import/postman$`),
    handler: (params, req) =>
      req.method === "POST" ? importPostmanHandler(params[0], params[1], req) : null,
  },
];

/**
 * Titik masuk tunggal untuk router. `null` = bukan route Menu API (lanjut ke
 * handler lain / `not_found`).
 */
export async function matchApiClientRoute(
  pathname: string,
  req: Request,
  url: URL,
): Promise<Response | null> {
  if (!pathname.includes("/api-collections")) return null;
  try {
    for (const route of ROUTES) {
      const match = route.regex.exec(pathname);
      if (!match) continue;
      const response = await route.handler(match.slice(1), req, url);
      if (response) return response;
      return json({ error: "method_not_allowed", path: pathname }, 405);
    }
    return null;
  } catch (error) {
    return errorResponse(error);
  }
}
