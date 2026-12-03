/**
 * Route statis untuk preview HTML di tab (PREVIEW-01).
 *
 * Kenapa route sendiri, bukan `/api/projects/:id/files/content`?
 * Handler itu membalas **JSON teks**, jadi `./style.css`, `../img/a.png`, atau
 * `<script src="app.js">` di dalam HTML yang dipreview tidak akan resolve.
 * Di sini path berbentuk segmen (`/preview/<projectId>/<rel>`) sehingga browser
 * menghitung URL relatif terhadap dokumen — persis seperti static server biasa.
 *
 * Keamanan: hanya `GET`/`HEAD`, root-scoped (`resolveWithinRoot`), dotfile /
 * `.git` / `node_modules` ditolak, plus `nosniff`/`no-store`/CSP
 * `frame-ancestors`. Aturan path ada di `server/preview-mime.ts` dan
 * `server/preview-resolve.ts` (murni, mudah diuji).
 *
 * Route ini **tidak** berada di bawah `/api/` supaya tidak terkena gate
 * `isAuthorized()`: iframe bisa saja berjalan di origin lain (lihat PREVIEW-07)
 * sehingga cookie `app_token` tidak tersedia. Karena itu guard path wajib
 * dipertahankan.
 */
import { getProject } from "../../db/db.ts";
import { contentTypeFor, parsePreviewPath, previewHeaders } from "../preview-mime.ts";
import { matchPreviewRoute, plainText, resolvePreviewPath } from "../preview-resolve.ts";

export {
  MAX_PREVIEW_BYTES,
  PREVIEW_PREFIX,
  type PreviewFileResult,
  type PreviewRoute,
  matchPreviewRoute,
  resolvePreviewFile,
  resolvePreviewPath,
} from "../preview-resolve.ts";

/** Handler HTTP; `null` bila request bukan untuk route preview. */
export async function handlePreviewRequest(req: Request): Promise<Response | null> {
  const route = matchPreviewRoute(new URL(req.url).pathname);
  if (!route) return null;

  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return plainText("Metode tidak didukung.", 405, { allow: "GET, HEAD" });
  }

  // Validasi path **sebelum** menyentuh DB: request sampah tidak perlu query.
  const parsed = parsePreviewPath(route.rawPath);
  if (!parsed.ok) return plainText(parsed.reason, parsed.status);

  const project = await getProject(route.projectId).catch(() => null);
  if (!project) return plainText("Project tidak ditemukan.", 404);

  const root = project.workspace_path?.trim();
  if (!root) return plainText("Workspace project belum diatur.", 400);

  const resolved = await resolvePreviewPath(root, parsed.path);
  if (!resolved.ok) return plainText(resolved.reason, resolved.status);

  const headers = previewHeaders(contentTypeFor(resolved.path));
  if (method === "HEAD") return new Response(null, { status: 200, headers });

  const bytes = await Deno.readFile(resolved.filePath).catch(() => null);
  if (!bytes) return plainText("not_found", 404);
  return new Response(bytes, { status: 200, headers });
}
