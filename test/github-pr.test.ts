import { deepEqual, equal, ok } from "node:assert/strict";
import type { GithubConfig } from "../src/config/schema.ts";
import {
  createPullRequest,
  getPullRequest,
  listFailedCheckRuns,
  listPullRequestComments,
  listPullRequests,
  listPullRequestsWithChecks,
  mergePullRequest,
} from "../src/integrations/github.ts";
import { APP_TOKEN_HEADER, appToken } from "../src/server/session.ts";

/**
 * PROD-4 (LOCAL-82B8E0) — alur pull request GitHub.
 *
 * Yang dijaga:
 * - payload `POST /repos/:org/:repo/pulls` benar (title/head/base + body opsional),
 * - status 401/403/404/422 GitHub dipetakan jadi pesan yang bisa ditampilkan,
 * - `getPullRequest` mengembalikan `mergeable` + agregat `check-runs`,
 * - `listPullRequests` memfilter `head` dengan format `org:branch`,
 * - tanpa token → error jelas tanpa memanggil jaringan,
 * - route `handleGithubPrRequest`: auth, 405, 404 project, 400 token kosong,
 *   dan `ticketId` menulis tautan PR ke deskripsi tiket lokal.
 */

// DB + secret key untuk test route (route membaca integrasi project).
const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);
Deno.env.set(
  "RND_SECRETS_KEY",
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),
);
const { resetMasterKeyCache } = await import("../src/secrets/master-key.ts");
resetMasterKeyCache();

const db = await import("../src/db/db.ts");
const { handleGithubPrRequest, parsePullRequestText } = await import(
  "../src/server/routes/github-pr.ts"
);

const CFG: GithubConfig = {
  baseUrl: "https://api.github.com",
  token: "ghp_test_token",
  org: "acme",
  repo: "app",
  defaultBranch: "main",
};

interface StubCall {
  url: string;
  init: RequestInit;
}

const originalFetch = globalThis.fetch;

/** Ganti `fetch` dengan antrean respons tetap; mengembalikan daftar panggilan. */
function stubFetch(responses: Array<{ status?: number; body: unknown }>): StubCall[] {
  const calls: StubCall[] = [];
  let index = 0;
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = responses[Math.min(index, responses.length - 1)] ??
      { status: 200, body: {} };
    index += 1;
    const text = typeof next.body === "string" ? next.body : JSON.stringify(next.body);
    return Promise.resolve(
      new Response(text, {
        status: next.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as typeof fetch;
  return calls;
}

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

function jsonBody(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
}

Deno.test("github-pr: createPullRequest mengirim payload yang benar", async () => {
  const calls = stubFetch([{
    status: 201,
    body: {
      number: 12,
      html_url: "https://github.com/acme/app/pull/12",
      title: "Add PR flow",
      state: "open",
      head: { ref: "feature/pr" },
      base: { ref: "main" },
    },
  }]);
  try {
    const res = await createPullRequest(CFG, {
      title: "Add PR flow",
      body: "Ringkasan perubahan",
      head: "feature/pr",
      base: "main",
    });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.status, 201);
      equal(res.data.number, 12);
      equal(res.data.url, "https://github.com/acme/app/pull/12");
      equal(res.data.head, "feature/pr");
      equal(res.data.base, "main");
      equal(res.data.merged, false);
    }

    equal(calls.length, 1);
    equal(calls[0].url, "https://api.github.com/repos/acme/app/pulls");
    equal((calls[0].init.method ?? "").toUpperCase(), "POST");
    deepEqual(jsonBody(calls[0].init), {
      title: "Add PR flow",
      body: "Ringkasan perubahan",
      head: "feature/pr",
      base: "main",
    });
    const headers = calls[0].init.headers as Record<string, string>;
    equal(headers.Authorization, "Bearer ghp_test_token");
    equal(headers.Accept, "application/vnd.github+json");
    equal(headers["X-GitHub-Api-Version"], "2022-11-28");
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: body kosong tidak dikirim, draft diteruskan", async () => {
  const calls = stubFetch([{ status: 201, body: { number: 13, html_url: "u" } }]);
  try {
    await createPullRequest(CFG, {
      title: "Draft PR",
      body: "   ",
      head: "feature/draft",
      base: "main",
      draft: true,
    });
    const payload = jsonBody(calls[0].init);
    equal("body" in payload, false);
    equal(payload.draft, true);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: head == base ditolak sebelum memanggil GitHub", async () => {
  const calls = stubFetch([{ status: 201, body: {} }]);
  try {
    const res = await createPullRequest(CFG, {
      title: "Sama",
      head: "main",
      base: "main",
    });
    equal(res.ok, false);
    if (!res.ok) ok(res.error.includes("sama"));
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: status 401/403/404/422 dipetakan jadi pesan jelas", async () => {
  const cases: Array<{ status: number; expect: string }> = [
    { status: 401, expect: "(401)" },
    { status: 403, expect: "(403)" },
    { status: 404, expect: "(404)" },
    { status: 422, expect: "Validation Failed" },
  ];
  try {
    for (const item of cases) {
      stubFetch([{
        status: item.status,
        body: item.status === 422
          ? {
            message: "Validation Failed",
            errors: [{ message: "No commits between main and feature/x" }],
          }
          : { message: `http ${item.status}` },
      }]);
      const res = await createPullRequest(CFG, {
        title: "Judul",
        head: "feature/x",
        base: "main",
      });
      equal(res.ok, false);
      if (!res.ok) {
        equal(res.status, item.status);
        ok(
          res.error.includes(item.expect),
          `error "${res.error}" harus memuat "${item.expect}"`,
        );
        ok(res.detail, "detail body GitHub ikut dikembalikan");
      }
    }

    stubFetch([{ status: 422, body: { message: "Validation Failed", errors: [] } }]);
    const conflict = await createPullRequest(CFG, { title: "J", head: "f", base: "main" });
    equal(conflict.ok, false);
    if (!conflict.ok) ok(conflict.error.includes("(422)"));
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: getPullRequest mengembalikan mergeable + agregat checks", async () => {
  const calls = stubFetch([
    {
      status: 200,
      body: {
        number: 12,
        html_url: "https://github.com/acme/app/pull/12",
        title: "Add PR flow",
        state: "open",
        mergeable: true,
        mergeable_state: "clean",
        head: { ref: "feature/pr", sha: "abc123" },
        base: { ref: "main" },
      },
    },
    {
      status: 200,
      body: {
        check_runs: [
          { status: "completed", conclusion: "success" },
          { status: "completed", conclusion: "failure" },
          { status: "in_progress", conclusion: null },
        ],
      },
    },
  ]);
  try {
    const res = await getPullRequest(CFG, 12);
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.number, 12);
      equal(res.data.mergeable, true);
      equal(res.data.mergeableState, "clean");
      equal(res.data.checks.state, "failure");
      equal(res.data.checks.total, 3);
      equal(res.data.checks.passed, 1);
      equal(res.data.checks.failed, 1);
      equal(res.data.checks.pending, 1);
    }
    equal(calls[0].url, "https://api.github.com/repos/acme/app/pulls/12");
    ok(calls[1].url.includes("/commits/abc123/check-runs"));
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: getPullRequest jumlah PR tidak valid = error tanpa jaringan", async () => {
  const calls = stubFetch([{ status: 200, body: {} }]);
  try {
    const res = await getPullRequest(CFG, 0);
    equal(res.ok, false);
    if (!res.ok) ok(res.error.includes("Nomor PR"));
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: listPullRequests memfilter head sebagai org:branch", async () => {
  const calls = stubFetch([{
    status: 200,
    body: [
      { number: 1, html_url: "https://github.com/acme/app/pull/1", title: "A", state: "open" },
      { number: 2, html_url: "https://github.com/acme/app/pull/2", title: "B", state: "open" },
    ],
  }]);
  try {
    const res = await listPullRequests(CFG, { head: "feature/pr", limit: 5 });
    equal(res.ok, true);
    if (res.ok) {
      deepEqual(res.data.map((pr) => pr.number), [1, 2]);
      equal(res.data[0].url, "https://github.com/acme/app/pull/1");
    }
    const url = new URL(calls[0].url);
    equal(url.pathname, "/repos/acme/app/pulls");
    equal(url.searchParams.get("head"), "acme:feature/pr");
    equal(url.searchParams.get("state"), "open");
    equal(url.searchParams.get("per_page"), "5");
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: tanpa token → error jelas tanpa memanggil jaringan", async () => {
  const calls = stubFetch([{ status: 201, body: {} }]);
  try {
    const res = await createPullRequest({ ...CFG, token: "" }, {
      title: "Judul",
      head: "feature/x",
      base: "main",
    });
    equal(res.ok, false);
    if (!res.ok) {
      equal(res.status, undefined);
      ok(res.error.includes("Token GitHub belum diisi"));
      ok(res.error.includes("repo"));
    }
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: org/repo kosong → error jelas", async () => {
  const calls = stubFetch([{ status: 200, body: [] }]);
  try {
    const res = await listPullRequests({ ...CFG, org: "", repo: "" });
    equal(res.ok, false);
    if (!res.ok) ok(res.error.includes("Org/repo GitHub belum diisi"));
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: parsePullRequestText menerima JSON dan teks biasa", () => {
  const fromJson = parsePullRequestText(
    '```json\n{"title":"Tambah alur PR","body":"Ringkasan\\n- poin"}\n```',
  );
  deepEqual(fromJson, { title: "Tambah alur PR", body: "Ringkasan\n- poin" });

  const fromText = parsePullRequestText("# Judul PR\n\nBaris deskripsi");
  deepEqual(fromText, { title: "Judul PR", body: "Baris deskripsi" });

  equal(parsePullRequestText("   "), null);
});

Deno.test("github-pr route: bukan milik modul ini → null", async () => {
  const res = await handleGithubPrRequest(
    new Request("http://127.0.0.1/api/projects/x/git/status"),
  );
  equal(res, null);
});

Deno.test("github-pr route: tanpa token aplikasi → 401", async () => {
  const res = await handleGithubPrRequest(
    new Request("http://127.0.0.1/api/projects/x/github/pull-request"),
  );
  ok(res instanceof Response);
  equal(res!.status, 401);
  equal(((await res!.json()) as { error: string }).error, "unauthorized");
});

Deno.test("github-pr route: method selain GET/POST → 405", async () => {
  const res = await handleGithubPrRequest(
    new Request("http://127.0.0.1/api/projects/x/github/pull-request", {
      method: "DELETE",
      headers: { [APP_TOKEN_HEADER]: appToken() },
    }),
  );
  equal(res!.status, 405);
});

function authed(path: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      [APP_TOKEN_HEADER]: appToken(),
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
}

Deno.test("github-pr route: project tidak dikenal → 404", async () => {
  const res = await handleGithubPrRequest(
    authed("/api/projects/tidak-ada/github/pull-request"),
  );
  equal(res!.status, 404);
  equal(((await res!.json()) as { error: string }).error, "project_not_found");
});

Deno.test("github-pr route: integrasi GitHub tanpa token → 400 dengan pesan jelas", async () => {
  const project = await db.createProject({
    id: crypto.randomUUID(),
    name: "PR Tanpa Token",
  });
  await db.upsertIntegration({
    id: crypto.randomUUID(),
    projectId: project.id,
    kind: "github",
    mode: "api",
    config: { baseUrl: "https://api.github.com", org: "acme", repo: "app" },
  });

  const res = await handleGithubPrRequest(
    authed(`/api/projects/${project.id}/github/pull-request`),
  );
  equal(res!.status, 400);
  const payload = (await res!.json()) as { error: string };
  ok(payload.error.includes("Token GitHub belum diisi"));
  ok(payload.error.includes("repo"));
});

Deno.test("github-pr route: buat PR + simpan tautan ke tiket lokal", async () => {
  const project = await db.createProject({ id: crypto.randomUUID(), name: "PR Project" });
  await db.upsertIntegration({
    id: crypto.randomUUID(),
    projectId: project.id,
    kind: "github",
    mode: "api",
    config: {
      baseUrl: "https://api.github.com",
      org: "acme",
      repo: "app",
      defaultBranch: "main",
      token: "ghp_project_token",
    },
  });
  const ticket = await db.createLocalTicket(project.id, {
    title: "Tiket dengan PR",
    description: "Catatan awal",
    status: "In Progress",
    type: "Story",
  });

  const calls = stubFetch([{
    status: 201,
    body: {
      number: 21,
      html_url: "https://github.com/acme/app/pull/21",
      title: "Alur PR",
      state: "open",
      head: { ref: "feature/pr" },
      base: { ref: "main" },
    },
  }]);
  try {
    const res = await handleGithubPrRequest(
      authed(`/api/projects/${project.id}/github/pull-request`, {
        method: "POST",
        body: JSON.stringify({
          title: "Alur PR",
          head: "feature/pr",
          base: "main",
          ticketId: ticket.id,
        }),
      }),
    );
    equal(res!.status, 200);
    const payload = (await res!.json()) as {
      ok: boolean;
      pr_url: string;
      pullRequest: { number: number };
      ticket?: { key: string; updated: boolean };
    };
    equal(payload.ok, true);
    equal(payload.pr_url, "https://github.com/acme/app/pull/21");
    equal(payload.pullRequest.number, 21);
    equal(payload.ticket?.updated, true);
    ok(payload.ticket?.key.startsWith("LOCAL-"));

    // Payload ke GitHub memakai token dari integrasi project (+ base default).
    const sent = jsonBody(calls[0].init);
    equal(sent.title, "Alur PR");
    equal(sent.head, "feature/pr");
    equal(sent.base, "main");
    equal(
      (calls[0].init.headers as Record<string, string>).Authorization,
      "Bearer ghp_project_token",
    );

    const updated = await db.getLocalTicket(ticket.id);
    ok(updated?.description.includes("https://github.com/acme/app/pull/21"));

    // Idempoten: memanggil ulang tidak menduplikasi tautan PR.
    stubFetch([{
      status: 201,
      body: { number: 21, html_url: "https://github.com/acme/app/pull/21" },
    }]);
    await handleGithubPrRequest(
      authed(`/api/projects/${project.id}/github/pull-request`, {
        method: "POST",
        body: JSON.stringify({
          title: "Alur PR",
          head: "feature/pr",
          base: "main",
          ticketId: ticket.id,
        }),
      }),
    );
    const twice = await db.getLocalTicket(ticket.id);
    const occurrences = (twice?.description.match(/pull\/21/g) ?? []).length;
    equal(occurrences, 1);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr route: ?secrets=1 mengirim konfigurasi ter-masking", async () => {
  const project = await db.createProject({ id: crypto.randomUUID(), name: "PR Secrets" });
  await db.upsertIntegration({
    id: crypto.randomUUID(),
    projectId: project.id,
    kind: "github",
    mode: "api",
    config: {
      baseUrl: "https://api.github.com",
      org: "acme",
      repo: "app",
      token: "ghp_rahasia",
    },
  });
  stubFetch([{ status: 200, body: [] }]);
  try {
    const res = await handleGithubPrRequest(
      authed(`/api/projects/${project.id}/github/pull-request?secrets=1`),
    );
    equal(res!.status, 200);
    const payload = (await res!.json()) as {
      integration?: Record<string, unknown>;
      pullRequests?: unknown[];
    };
    equal(payload.integration?.org, "acme");
    equal(payload.integration?.token, "••••••••");
    ok(Array.isArray(payload.pullRequests));

    const plain = await handleGithubPrRequest(
      authed(`/api/projects/${project.id}/github/pull-request`),
    );
    const plainPayload = (await plain!.json()) as { integration?: unknown };
    equal(plainPayload.integration, undefined);
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: mergePullRequest memakai PUT + merge_method", async () => {
  const calls = stubFetch([{
    status: 200,
    body: { merged: true, message: "Pull Request successfully merged", sha: "abc123" },
  }]);
  try {
    const res = await mergePullRequest(CFG, 12, { method: "squash" });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.merged, true);
      equal(res.data.sha, "abc123");
    }
    equal(calls[0].url, "https://api.github.com/repos/acme/app/pulls/12/merge");
    equal((calls[0].init.method ?? "").toUpperCase(), "PUT");
    deepEqual(jsonBody(calls[0].init), { merge_method: "squash" });
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: mergePullRequest memetakan 405/409 + metode tak dikenal", async () => {
  stubFetch([{ status: 405, body: { message: "Pull Request is not mergeable" } }]);
  try {
    const res = await mergePullRequest(CFG, 12);
    equal(res.ok, false);
    if (!res.ok) {
      equal(res.status, 405);
      ok(res.error.includes("405"));
      ok(res.error.includes("not mergeable"));
    }

    stubFetch([{ status: 409, body: { message: "Head branch was modified" } }]);
    const conflict = await mergePullRequest(CFG, 12, { sha: "old" });
    equal(conflict.ok, false);
    if (!conflict.ok) equal(conflict.status, 409);

    const invalid = await mergePullRequest(CFG, 12, {
      method: "fast-forward" as unknown as "merge",
    });
    equal(invalid.ok, false);
    if (!invalid.ok) ok(invalid.error.includes("Metode merge"));
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: listPullRequestComments gabung review + percakapan", async () => {
  const calls = stubFetch([
    {
      status: 200,
      body: [{
        id: 2,
        body: "Pakai early return",
        path: "src/app.ts",
        line: 42,
        diff_hunk: "@@ -1,2 +1,3 @@",
        created_at: "2026-01-02T00:00:00Z",
        html_url: "https://github.com/acme/app/pull/12#discussion_r2",
        in_reply_to_id: 1,
        user: { login: "alice" },
      }],
    },
    {
      status: 200,
      body: [{
        id: 1,
        body: "LGTM overall",
        created_at: "2026-01-01T00:00:00Z",
        html_url: "https://github.com/acme/app/pull/12#issuecomment-1",
        user: { login: "bob" },
      }],
    },
  ]);
  try {
    const res = await listPullRequestComments(CFG, 12);
    equal(res.ok, true);
    if (res.ok) {
      deepEqual(res.data.map((item) => item.id), [1, 2]);
      const review = res.data[1];
      equal(review.kind, "review");
      equal(review.path, "src/app.ts");
      equal(review.line, 42);
      equal(review.diffHunk, "@@ -1,2 +1,3 @@");
      equal(review.inReplyTo, 1);
      equal(review.author, "alice");
      equal(res.data[0].kind, "issue");
    }
    ok(calls[0].url.includes("/pulls/12/comments"));
    ok(calls[1].url.includes("/issues/12/comments"));
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: listFailedCheckRuns baca log + annotation gagal", async () => {
  const calls = stubFetch([
    { status: 200, body: { number: 12, head: { sha: "abc123" } } },
    {
      status: 200,
      body: {
        check_runs: [
          {
            id: 9,
            name: "ci / test",
            status: "completed",
            conclusion: "failure",
            html_url: "https://github.com/acme/app/runs/9",
            details_url: "https://github.com/acme/app/actions/runs/9",
            output: {
              title: "Test gagal",
              summary: "2 test gagal",
              text: "FAIL src/app.test.ts",
            },
          },
          {
            id: 10,
            name: "ci / lint",
            status: "completed",
            conclusion: "success",
            output: {},
          },
        ],
      },
    },
    {
      status: 200,
      body: [{
        path: "src/app.ts",
        message: "Expected 400",
        annotation_level: "failure",
        start_line: 7,
      }],
    },
  ]);
  try {
    const res = await listFailedCheckRuns(CFG, 12);
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.length, 1);
      equal(res.data[0].name, "ci / test");
      equal(res.data[0].conclusion, "failure");
      equal(res.data[0].title, "Test gagal");
      equal(res.data[0].text, "FAIL src/app.test.ts");
      equal(res.data[0].annotations[0].path, "src/app.ts");
      equal(res.data[0].annotations[0].message, "Expected 400");
    }
    ok(calls[2].url.includes("/check-runs/9/annotations"));
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr: listPullRequestsWithChecks menambah status CI per PR", async () => {
  stubFetch([
    {
      status: 200,
      body: [{
        number: 12,
        html_url: "https://github.com/acme/app/pull/12",
        title: "PR",
        state: "open",
        mergeable: true,
        mergeable_state: "clean",
        head: { ref: "feature/pr", sha: "abc123" },
        base: { ref: "main" },
      }],
    },
    {
      status: 200,
      body: { check_runs: [{ status: "completed", conclusion: "success" }] },
    },
  ]);
  try {
    const res = await listPullRequestsWithChecks(CFG);
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data[0].mergeable, true);
      equal(res.data[0].mergeableState, "clean");
      equal(res.data[0].checks.state, "success");
      equal(res.data[0].checks.passed, 1);
    }
  } finally {
    restoreFetch();
  }
});

async function projectWithGithub(name: string): Promise<string> {
  const project = await db.createProject({ id: crypto.randomUUID(), name });
  await db.upsertIntegration({
    id: crypto.randomUUID(),
    projectId: project.id,
    kind: "github",
    mode: "api",
    config: {
      baseUrl: "https://api.github.com",
      org: "acme",
      repo: "app",
      defaultBranch: "main",
      token: "ghp_project_token",
    },
  });
  return project.id;
}

Deno.test("github-pr route: PR Inbox list + merge + comments + checks", async () => {
  const projectId = await projectWithGithub("PR Inbox");
  const base = `/api/projects/${projectId}/github/pulls`;

  stubFetch([
    {
      status: 200,
      body: [{
        number: 7,
        html_url: "https://github.com/acme/app/pull/7",
        title: "PR inbox",
        state: "open",
        mergeable: true,
        mergeable_state: "clean",
        head: { ref: "feature/inbox", sha: "sha7" },
        base: { ref: "main" },
      }],
    },
    { status: 200, body: { check_runs: [{ status: "completed", conclusion: "success" }] } },
  ]);
  try {
    const list = await handleGithubPrRequest(authed(base));
    equal(list!.status, 200);
    const listBody = (await list!.json()) as {
      pullRequests: Array<{ number: number; checks: { state: string } }>;
    };
    equal(listBody.pullRequests[0].number, 7);
    equal(listBody.pullRequests[0].checks.state, "success");
  } finally {
    restoreFetch();
  }

  const calls = stubFetch([{
    status: 200,
    body: { merged: true, message: "ok", sha: "merge-sha" },
  }]);
  try {
    const mergePath = `${base}/7/merge`;
    const body = JSON.stringify({ method: "rebase" });
    const mergeInit = { method: "POST", body };
    const merged = await handleGithubPrRequest(authed(mergePath, mergeInit));
    equal(merged!.status, 200);
    const payload = (await merged!.json()) as { ok: boolean; merge: { merged: boolean } };
    equal(payload.ok, true);
    equal(payload.merge.merged, true);
    equal(jsonBody(calls[0].init).merge_method, "rebase");
    ok(calls[0].url.endsWith("/pulls/7/merge"));
  } finally {
    restoreFetch();
  }

  stubFetch([
    { status: 200, body: [{ id: 1, body: "Tolong dirapikan", user: { login: "alice" } }] },
    { status: 200, body: [] },
  ]);
  try {
    const commentPath = `${base}/7/comments`;
    const res = await handleGithubPrRequest(authed(commentPath));
    equal(res!.status, 200);
    const payload = (await res!.json()) as { comments: Array<{ body: string }> };
    equal(payload.comments[0].body, "Tolong dirapikan");
  } finally {
    restoreFetch();
  }

  stubFetch([
    { status: 200, body: { number: 7, head: { sha: "sha7" } } },
    {
      status: 200,
      body: {
        check_runs: [{
          id: 3,
          name: "ci / test",
          status: "completed",
          conclusion: "failure",
          output: { title: "Test gagal", text: "FAIL" },
        }],
      },
    },
    { status: 200, body: [] },
  ]);
  try {
    const checkPath = `${base}/7/checks`;
    const res = await handleGithubPrRequest(authed(checkPath));
    equal(res!.status, 200);
    const payload = (await res!.json()) as {
      failed: Array<{ name: string; text: string }>;
      checks: { state: string };
    };
    equal(payload.failed[0].name, "ci / test");
    equal(payload.failed[0].text, "FAIL");
    equal(payload.checks.state, "failure");
  } finally {
    restoreFetch();
  }
});

Deno.test("github-pr route: nomor PR invalid → 400, method salah → 405", async () => {
  const projectId = await projectWithGithub("PR Inbox Invalid");
  const base = `/api/projects/${projectId}/github/pulls`;

  const zeroPath = `${base}/0/comments`;
  const bad = await handleGithubPrRequest(authed(zeroPath));
  equal(bad!.status, 400);
  const payload = (await bad!.json()) as { error: string };
  equal(payload.error, "Nomor PR tidak valid.");

  const wrongPath = `${base}/7/comments`;
  const wrong = await handleGithubPrRequest(authed(wrongPath, { method: "POST" }));
  equal(wrong!.status, 405);
});

Deno.test("github-pr route: checkout tanpa workspace → 400 yang jelas", async () => {
  const projectId = await projectWithGithub("PR Inbox No Workspace");
  const path = `/api/projects/${projectId}/github/pulls/7/checkout`;
  stubFetch([{
    status: 200,
    body: { number: 7, head: { ref: "feature/inbox", sha: "sha7" }, base: { ref: "main" } },
  }]);
  try {
    const init = { method: "POST", body: "{}" };
    const res = await handleGithubPrRequest(authed(path, init));
    equal(res!.status, 400);
    const payload = (await res!.json()) as { error: string };
    ok(payload.error.includes("Workspace"));
  } finally {
    restoreFetch();
  }
});

Deno.test({
  name: "github-pr: cleanup",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    db.closeDb();
    resetMasterKeyCache();
    Deno.env.delete("RND_APP_DATA_DIR");
    Deno.env.delete("RND_SECRETS_KEY");
    await Deno.remove(dataDir, { recursive: true });
  },
});
