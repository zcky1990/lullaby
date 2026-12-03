import { equal } from "node:assert/strict";
import { join } from "node:path";
import {
  contentTypeFor,
  parsePreviewPath,
  previewHeaders,
} from "../src/server/preview-mime.ts";
import {
  matchPreviewRoute,
  resolvePreviewFile,
  resolvePreviewPath,
} from "../src/server/preview-resolve.ts";
import { handlePreviewRequest } from "../src/server/routes/preview.ts";

/**
 * PREVIEW-02 — guard route preview HTML.
 *
 * Test ini sengaja **tidak** menyentuh DB: `handlePreviewRequest` hanya dipanggil
 * untuk kasus yang berhenti sebelum `getProject()` (non-preview, metode salah,
 * path tidak valid). Resolusi file diuji lewat `resolvePreviewPath()` dengan
 * direktori temporer.
 */

const root = await Deno.makeTempDir();
const outside = await Deno.makeTempDir();

await Deno.mkdir(join(root, "src"), { recursive: true });
await Deno.mkdir(join(root, "dist"), { recursive: true });
await Deno.mkdir(join(root, ".git"), { recursive: true });
await Deno.mkdir(join(root, "node_modules", "pkg"), { recursive: true });
await Deno.mkdir(join(root, ".well-known"), { recursive: true });
await Deno.writeTextFile(join(root, "index.html"), "<h1>halo</h1>");
await Deno.writeTextFile(join(root, "dist", "index.html"), "<h1>dist</h1>");
await Deno.writeTextFile(join(root, "src", "style.css"), "body{color:red}");
await Deno.writeTextFile(join(root, "logo.svg"), "<svg/>");
await Deno.writeTextFile(join(root, ".env"), "SECRET=1");
await Deno.writeTextFile(join(root, ".git", "config"), "[core]");
await Deno.writeTextFile(join(root, "node_modules", "pkg", "index.js"), "x");
await Deno.writeTextFile(join(root, ".well-known", "security.txt"), "ok");
await Deno.writeTextFile(join(root, "100% done.html"), "<p>persen</p>");
await Deno.writeTextFile(join(root, ".gitignore"), "dist\n");
await Deno.writeTextFile(join(outside, "secret.txt"), "rahasia");
await Deno.symlink(join(outside, "secret.txt"), join(root, "escape.txt"));

Deno.test("contentTypeFor: peta ekstensi dan charset", () => {
  equal(contentTypeFor("index.html"), "text/html; charset=utf-8");
  equal(contentTypeFor("src/style.css"), "text/css; charset=utf-8");
  equal(contentTypeFor("logo.svg"), "image/svg+xml; charset=utf-8");
  equal(contentTypeFor("logo.png"), "image/png");
  equal(contentTypeFor("font.woff2"), "font/woff2");
  equal(contentTypeFor("data.json"), "application/json; charset=utf-8");
  equal(contentTypeFor("blob.unknownext"), "application/octet-stream");
  equal(contentTypeFor("Makefile"), "application/octet-stream");
});

Deno.test("parsePreviewPath: path normal", () => {
  equal(parsePreviewPath("index.html").ok, true);
  const nested = parsePreviewPath("src/style.css");
  equal(nested.ok && nested.path, "src/style.css");
  const empty = parsePreviewPath("");
  equal(empty.ok && empty.path, "");
  const decoded = parsePreviewPath("100%25%20done.html");
  equal(decoded.ok && decoded.path, "100% done.html");
  const wellKnown = parsePreviewPath(".well-known/security.txt");
  equal(wellKnown.ok, true);
});

Deno.test("parsePreviewPath: traversal dan segmen berbahaya ditolak", () => {
  const cases: Array<[string, number]> = [
    ["../etc/passwd", 400],
    ["..%2f..%2fetc/passwd", 400],
    ["src/../../secret", 400],
    ["%2e%2e/secret", 400],
    ["src%5c..%5cwin.ini", 400],
    ["bad%zz", 400],
    ["src/%00style.css", 400],
  ];
  for (const [input, status] of cases) {
    const result = parsePreviewPath(input);
    equal(result.ok, false, `harus ditolak: ${input}`);
    equal(result.ok === false && result.status, status, `status salah: ${input}`);
  }
});

Deno.test("parsePreviewPath: dotfile dan node_modules ditolak", () => {
  for (const input of [".env", ".git/config", ".gitignore", "node_modules/pkg/index.js"]) {
    const result = parsePreviewPath(input);
    equal(result.ok, false, `harus ditolak: ${input}`);
    equal(result.ok === false && result.status, 403, `status salah: ${input}`);
  }
});

Deno.test("matchPreviewRoute: cocok hanya untuk prefix /preview/", () => {
  const matched = matchPreviewRoute("/preview/abc/src/style.css");
  equal(matched?.projectId, "abc");
  equal(matched?.rawPath, "src/style.css");

  const bare = matchPreviewRoute("/preview/abc");
  equal(bare?.rawPath, "");

  equal(matchPreviewRoute("/preview/"), null);
  equal(matchPreviewRoute("/api/projects/abc/files"), null);
  equal(matchPreviewRoute("/assets/index.js"), null);
});

Deno.test("resolvePreviewPath: file, direktori, dan index.html", async () => {
  const file = await resolvePreviewPath(root, "src/style.css");
  equal(file.ok, true);
  equal(file.ok && file.path, "src/style.css");
  equal(file.ok && (await Deno.readTextFile(file.filePath)), "body{color:red}");

  const index = await resolvePreviewPath(root, "");
  equal(index.ok && index.path, "index.html");

  const nested = await resolvePreviewPath(root, "dist");
  equal(nested.ok && nested.path, "dist/index.html");

  const missing = await resolvePreviewPath(root, "tidak-ada.html");
  equal(missing.ok, false);
  equal(missing.ok === false && missing.status, 404);
});

Deno.test("resolvePreviewPath: symlink keluar root ditolak", async () => {
  const escaped = await resolvePreviewPath(root, "escape.txt");
  equal(escaped.ok, false, "symlink keluar root harus ditolak");
  equal(escaped.ok === false && escaped.status, 403);
});

Deno.test("resolvePreviewFile: decode + validasi path URL", async () => {
  const encoded = await resolvePreviewFile(root, "100%25%20done.html");
  equal(encoded.ok, true, "path dengan % dan spasi harus bisa dibuka");
  equal(encoded.ok && (await Deno.readTextFile(encoded.filePath)), "<p>persen</p>");

  const traversal = await resolvePreviewFile(root, "..%2F..%2Fetc%2Fpasswd");
  equal(traversal.ok, false);
  equal(traversal.ok === false && traversal.status, 400);
});

Deno.test("previewHeaders: header keamanan wajib ada", () => {
  const headers = previewHeaders(contentTypeFor("index.html"));
  equal(headers.get("content-type"), "text/html; charset=utf-8");
  equal(headers.get("x-content-type-options"), "nosniff");
  equal(headers.get("cache-control"), "no-store");
  equal(headers.get("referrer-policy"), "no-referrer");
  equal(headers.get("content-security-policy")?.includes("frame-ancestors"), true);
});

Deno.test("handlePreviewRequest: bukan route preview → null", async () => {
  const request = new Request("http://127.0.0.1:9999/api/health");
  equal(await handlePreviewRequest(request), null);
});

Deno.test("handlePreviewRequest: metode selain GET/HEAD → 405", async () => {
  const request = new Request("http://127.0.0.1:9999/preview/abc/index.html", {
    method: "POST",
  });
  const response = await handlePreviewRequest(request);
  equal(response?.status, 405);
  equal(response?.headers.get("allow"), "GET, HEAD");
});

Deno.test("handlePreviewRequest: path berbahaya ditolak sebelum menyentuh DB", async () => {
  const traversal = await handlePreviewRequest(
    new Request("http://127.0.0.1:9999/preview/abc/..%2F..%2Fetc%2Fpasswd"),
  );
  equal(traversal?.status, 400);

  const dotfile = await handlePreviewRequest(
    new Request("http://127.0.0.1:9999/preview/abc/.env"),
  );
  equal(dotfile?.status, 403);
  equal(dotfile?.headers.get("x-content-type-options"), "nosniff");
});

Deno.test({
  name: "preview test cleanup",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(outside, { recursive: true });
  },
});
