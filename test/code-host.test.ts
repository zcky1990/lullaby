import { deepEqual, equal, ok } from "node:assert/strict";
import type { BitbucketConfig, GitlabConfig } from "../src/config/schema.ts";
import {
  createBitbucketPullRequest,
  createBitbucketCodeHost,
  getBitbucketChecksReport,
  getBitbucketPullRequest,
  listBitbucketPullRequestComments,
  listBitbucketPullRequests,
  listBitbucketPullRequestsWithChecks,
  mergeBitbucketPullRequest,
} from "../src/integrations/bitbucket.ts";
import {
  checksFromCounts,
  normalizeLimit,
  normalizeRequestNumber,
} from "../src/integrations/code-host.ts";
import { createGithubCodeHost } from "../src/integrations/github.ts";
import {
  createGitlabCodeHost,
  createMergeRequest,
  getMergeRequest,
  getMergeRequestChecksReport,
  listMergeRequestNotes,
  listMergeRequests,
  listMergeRequestsWithChecks,
  mergeMergeRequest,
} from "../src/integrations/gitlab.ts";
import { APP_TOKEN_HEADER, appToken } from "../src/server/session.ts";

/**
 * NEXT-8 (`LOCAL-5E7F94`) — dukungan GitLab Merge Request & Bitbucket PR.
 *
 * Yang dijaga:
 * - GitLab: payload `POST /api/v4/projects/:id/merge_requests` (draft via
 *   prefix judul), `iid` → nomor MR, status pipeline jadi `checks`,
 *   `has_conflicts`/`detailed_merge_status` jadi `mergeable`, merge PUT,
 *   komentar dari `/notes`.
 * - Bitbucket: payload PR (source/destination branch), auth Bearer vs Basic,
 *   statuses commit → `checks`, `merge_strategy` per metode, komentar.
 * - Adapter: `createGithubCodeHost` tetap bicara GitHub (tanpa regresi),
 *   `resolveCodeHost` memilih provider project (setting → fallback).
 * - Route: `/api/projects/:id/code-host` (provider aktif) dan alur PR/MR untuk
 *   project GitLab (termasuk tautan MR ke deskripsi tiket lokal).
 */

const dataDir = await Deno.makeTempDir();
Deno.env.set("RND_APP_DATA_DIR", dataDir);
Deno.env.set(
  "RND_SECRETS_KEY",
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),
);
const { resetMasterKeyCache } = await import("../src/secrets/master-key.ts");
resetMasterKeyCache();

const db = await import("../src/db/db.ts");
const { handleGithubPrRequest } = await import("../src/server/routes/github-pr.ts");
const codeHostServer = await import("../src/server/code-host.ts");
const { resolveCodeHost, activeCodeHostProvider, writeCodeHostProvider } = codeHostServer;

const GITLAB: GitlabConfig = {
  baseUrl: "https://gitlab.com",
  token: "glpat_test",
  projectId: "group/app",
  defaultBranch: "main",
};

const BITBUCKET: BitbucketConfig = {
  baseUrl: "https://api.bitbucket.org/2.0",
  token: "bb_token",
  username: undefined,
  workspace: "acme",
  repo: "app",
  defaultBranch: "main",
};

interface StubCall {
  url: string;
  init: RequestInit;
}

const originalFetch = globalThis.fetch;

function stubFetch(responses: Array<{ status?: number; body: unknown }>): StubCall[] {
  const calls: StubCall[] = [];
  let index = 0;
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = responses[Math.min(index, responses.length - 1)] ?? { status: 200, body: {} };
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

/* -------------------------------------------------------------------------- *
 * Helper murni (`code-host.ts`)
 * -------------------------------------------------------------------------- */

Deno.test("code-host: helper murni menormalkan nomor & limit + agregasi checks", () => {
  equal(normalizeRequestNumber(12.9), 12);
  equal(normalizeRequestNumber(0), null);
  equal(normalizeRequestNumber(-1), null);
  equal(normalizeLimit(undefined), 10);
  equal(normalizeLimit(500), 100);
  equal(normalizeLimit(0), 10);

  deepEqual(checksFromCounts({ passed: 2, failed: 0, pending: 0 }), {
    state: "success",
    total: 2,
    passed: 2,
    failed: 0,
    pending: 0,
  });
  equal(checksFromCounts({ passed: 1, failed: 1, pending: 1 }).state, "failure");
  equal(checksFromCounts({ passed: 0, failed: 0, pending: 1 }).state, "pending");
  equal(checksFromCounts({ passed: 0, failed: 0, pending: 0 }).state, "none");
});

Deno.test("code-host: adapter GitHub tetap memakai REST GitHub", async () => {
  const host = createGithubCodeHost({
    baseUrl: "https://api.github.com",
    token: "ghp_test",
    org: "acme",
    repo: "app",
    defaultBranch: "main",
  });
  equal(host.provider, "github");
  equal(host.requestKind, "PR");
  equal(host.isReady(), true);
  equal(host.configError(), null);

  const calls = stubFetch([{ status: 201, body: { number: 5, html_url: "https://gh/pr/5" } }]);
  try {
    const created = await host.createPullRequest({
      title: "Judul",
      head: "feature/x",
      base: "main",
    });
    equal(created.ok, true);
    equal(calls[0].url, "https://api.github.com/repos/acme/app/pulls");
  } finally {
    restoreFetch();
  }

  const broken = createGithubCodeHost({
    baseUrl: "https://api.github.com",
    token: "",
    org: "acme",
    repo: "app",
    defaultBranch: "main",
  });
  equal(broken.isReady(), false);
  ok(broken.configError()?.includes("Token GitHub belum diisi"));
});

/* -------------------------------------------------------------------------- *
 * GitLab
 * -------------------------------------------------------------------------- */

Deno.test("gitlab: createMergeRequest mengirim payload yang benar", async () => {
  const calls = stubFetch([{
    status: 201,
    body: {
      iid: 7,
      web_url: "https://gitlab.com/group/app/-/merge_requests/7",
      title: "Tambah fitur",
      state: "opened",
      source_branch: "feature/x",
      target_branch: "main",
    },
  }]);
  try {
    const res = await createMergeRequest(GITLAB, {
      title: "Tambah fitur",
      body: "Ringkasan",
      head: "feature/x",
      base: "main",
    });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.number, 7);
      equal(res.data.url, "https://gitlab.com/group/app/-/merge_requests/7");
      equal(res.data.head, "feature/x");
      equal(res.data.base, "main");
      equal(res.data.draft, false);
      equal(res.data.merged, false);
    }

    equal(calls[0].url, "https://gitlab.com/api/v4/projects/group%2Fapp/merge_requests");
    equal((calls[0].init.method ?? "").toUpperCase(), "POST");
    const sent = jsonBody(calls[0].init);
    equal(sent.source_branch, "feature/x");
    equal(sent.target_branch, "main");
    equal(sent.title, "Tambah fitur");
    equal(sent.description, "Ringkasan");
    const headers = calls[0].init.headers as Record<string, string>;
    equal(headers["PRIVATE-TOKEN"], "glpat_test");
    equal(headers.Authorization, "Bearer glpat_test");
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: draft memakai prefix judul, head == base ditolak", async () => {
  const calls = stubFetch([{ status: 201, body: { iid: 9, web_url: "u" } }]);
  try {
    await createMergeRequest(GITLAB, {
      title: "Judul",
      head: "feature/draft",
      base: "main",
      draft: true,
    });
    equal(jsonBody(calls[0].init).title, "Draft: Judul");

    const same = await createMergeRequest(GITLAB, {
      title: "Judul",
      head: "main",
      base: "main",
    });
    equal(same.ok, false);
    if (!same.ok) ok(same.error.includes("sama"));
    equal(calls.length, 1);
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: tanpa token / project kosong → error jelas tanpa jaringan", async () => {
  const calls = stubFetch([{ status: 200, body: {} }]);
  try {
    const noToken = await createMergeRequest(
      { ...GITLAB, token: "" },
      { title: "J", head: "f", base: "main" },
    );
    equal(noToken.ok, false);
    if (!noToken.ok) {
      ok(noToken.error.includes("Token GitLab belum diisi"));
      ok(noToken.error.includes("api"));
    }

    const noProject = await listMergeRequests({ ...GITLAB, projectId: undefined });
    equal(noProject.ok, false);
    if (!noProject.ok) ok(noProject.error.includes("Project ID/path GitLab belum diisi"));
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: status 401/404/409/422 dipetakan jadi pesan jelas", async () => {
  try {
    const cases: Array<{ status: number; expect: string }> = [
      { status: 401, expect: "(401)" },
      { status: 404, expect: "(404)" },
      { status: 409, expect: "Konflik (409)" },
      { status: 422, expect: "(422)" },
    ];
    for (const item of cases) {
      stubFetch([{ status: item.status, body: { message: "boom" } }]);
      const res = await createMergeRequest(GITLAB, { title: "J", head: "f", base: "main" });
      equal(res.ok, false);
      if (!res.ok) {
        equal(res.status, item.status);
        ok(
          res.error.includes(item.expect),
          `error "${res.error}" harus memuat "${item.expect}"`,
        );
        ok(res.detail, "detail body GitLab ikut dikembalikan");
      }
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: getMergeRequest membaca pipeline jadi checks + mergeable", async () => {
  const calls = stubFetch([
    {
      status: 200,
      body: {
        iid: 7,
        web_url: "https://gitlab.com/group/app/-/merge_requests/7",
        title: "Tambah fitur",
        state: "opened",
        source_branch: "feature/x",
        target_branch: "main",
        has_conflicts: false,
        detailed_merge_status: "mergeable",
      },
    },
    { status: 200, body: [{ id: 99, status: "failed", web_url: "https://gitlab.com/p/99" }] },
  ]);
  try {
    const res = await getMergeRequest(GITLAB, 7);
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.mergeable, true);
      equal(res.data.mergeableState, "clean");
      equal(res.data.checks.state, "failure");
      equal(res.data.checks.total, 1);
      equal(res.data.checks.failed, 1);
    }
    ok(calls[0].url.endsWith("/projects/group%2Fapp/merge_requests/7"));
    ok(calls[1].url.includes("/merge_requests/7/pipelines"));
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: konflik & status blocked dipetakan ke mergeable", async () => {
  stubFetch([
    {
      status: 200,
      body: {
        iid: 3,
        state: "opened",
        has_conflicts: true,
        detailed_merge_status: "cannot_be_merged",
      },
    },
    { status: 200, body: [] },
  ]);
  try {
    const conflict = await getMergeRequest(GITLAB, 3);
    equal(conflict.ok, true);
    if (conflict.ok) {
      equal(conflict.data.mergeable, false);
      equal(conflict.data.mergeableState, "dirty");
      equal(conflict.data.checks.state, "none");
    }

    stubFetch([
      {
        status: 200,
        body: {
          iid: 4,
          state: "opened",
          has_conflicts: false,
          detailed_merge_status: "ci_must_pass",
        },
      },
      { status: 200, body: [] },
    ]);
    const blocked = await getMergeRequest(GITLAB, 4);
    if (blocked.ok) {
      equal(blocked.data.mergeable, null);
      equal(blocked.data.mergeableState, "ci_must_pass");
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: listMergeRequests + withChecks memfilter source_branch", async () => {
  stubFetch([
    { status: 200, body: [{ iid: 1, state: "opened", source_branch: "feature/x" }] },
    { status: 200, body: [{ iid: 2, state: "opened" }] },
    { status: 200, body: [{ id: 5, status: "success" }] },
  ]);
  try {
    const list = await listMergeRequests(GITLAB, { head: "feature/x", limit: 5 });
    equal(list.ok, true);
    if (list.ok) equal(list.data[0].number, 1);

    const rows = await listMergeRequestsWithChecks(GITLAB, { limit: 5 });
    equal(rows.ok, true);
    if (rows.ok) {
      equal(rows.data[0].checks.state, "success");
      equal(rows.data[0].mergeableState, "unknown");
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: mergeMergeRequest memakai PUT + squash", async () => {
  const calls = stubFetch([{
    status: 200,
    body: { iid: 7, state: "merged", merge_commit_sha: "merge-sha" },
  }]);
  try {
    const res = await mergeMergeRequest(GITLAB, 7, { method: "squash", commitMessage: "pesan" });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.merged, true);
      equal(res.data.sha, "merge-sha");
    }
    ok(calls[0].url.endsWith("/merge_requests/7/merge"));
    equal((calls[0].init.method ?? "").toUpperCase(), "PUT");
    const sent = jsonBody(calls[0].init);
    equal(sent.squash, true);
    equal(sent.squash_commit_message, "pesan");

    const invalid = await mergeMergeRequest(GITLAB, 7, {
      method: "fast-forward" as unknown as "merge",
    });
    equal(invalid.ok, false);
    if (!invalid.ok) ok(invalid.error.includes("Metode merge"));
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: notes jadi komentar percakapan (sistem dilewati)", async () => {
  const calls = stubFetch([{
    status: 200,
    body: [
      { id: 1, body: "LGTM", system: false, author: { username: "alice" }, created_at: "t1" },
      { id: 2, body: "changed branch", system: true, created_at: "t2" },
      { id: 3, body: "Tolong rapikan", system: false, author: { name: "Bob" }, created_at: "t3" },
    ],
  }]);
  try {
    const res = await listMergeRequestNotes(GITLAB, 7);
    equal(res.ok, true);
    if (res.ok) {
      deepEqual(res.data.map((item) => item.id), [1, 3]);
      equal(res.data[0].kind, "issue");
      equal(res.data[0].author, "alice");
      equal(res.data[1].author, "Bob");
    }
    ok(calls[0].url.includes("/merge_requests/7/notes"));
  } finally {
    restoreFetch();
  }
});

Deno.test("gitlab: checks report mengambil job gagal dari pipeline terakhir", async () => {
  stubFetch([
    { status: 200, body: { iid: 7, state: "opened", detailed_merge_status: "ci_must_pass" } },
    { status: 200, body: [{ id: 99, status: "failed", web_url: "https://gitlab.com/p/99" }] },
    {
      status: 200,
      body: [
        {
          id: 11,
          name: "rspec",
          stage: "test",
          status: "failed",
          web_url: "https://job/11",
        },
      ],
    },
  ]);
  try {
    const report = await getMergeRequestChecksReport(GITLAB, 7);
    equal(report.ok, true);
    if (report.ok) {
      equal(report.data.checks.state, "failure");
      equal(report.data.failed.length, 1);
      equal(report.data.failed[0].name, "test / rspec");
      equal(report.data.failed[0].conclusion, "failure");
      equal(report.data.failed[0].url, "https://job/11");
      equal(report.data.failed[0].detailsUrl, "https://gitlab.com/p/99");
    }
  } finally {
    restoreFetch();
  }
});

/* -------------------------------------------------------------------------- *
 * Bitbucket
 * -------------------------------------------------------------------------- */

Deno.test("bitbucket: createBitbucketPullRequest mengirim source/destination", async () => {
  const calls = stubFetch([{
    status: 201,
    body: {
      id: 42,
      title: "Tambah fitur",
      state: "OPEN",
      source: { branch: { name: "feature/x" }, commit: { hash: "sha42" } },
      destination: { branch: { name: "main" } },
      links: { html: { href: "https://bitbucket.org/acme/app/pull-requests/42" } },
    },
  }]);
  try {
    const res = await createBitbucketPullRequest(BITBUCKET, {
      title: "Tambah fitur",
      body: "Ringkasan",
      head: "feature/x",
      base: "main",
    });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.number, 42);
      equal(res.data.state, "open");
      equal(res.data.url, "https://bitbucket.org/acme/app/pull-requests/42");
      equal(res.data.head, "feature/x");
    }
    equal(calls[0].url, "https://api.bitbucket.org/2.0/repositories/acme/app/pullrequests");
    const sent = jsonBody(calls[0].init);
    deepEqual(sent.source, { branch: { name: "feature/x" } });
    deepEqual(sent.destination, { branch: { name: "main" } });
    equal(sent.description, "Ringkasan");
    equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer bb_token");
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: username → Basic auth, error 401/404 dipetakan", async () => {
  const calls = stubFetch([{ status: 401, body: { error: { message: "Invalid token" } } }]);
  try {
    const res = await createBitbucketPullRequest(
      { ...BITBUCKET, username: "bot@example.com", token: "app-password" },
      { title: "J", head: "f", base: "main" },
    );
    equal(res.ok, false);
    if (!res.ok) {
      equal(res.status, 401);
      ok(res.error.includes("(401)"));
      ok(res.error.includes("Invalid token"));
    }
    const authorization = (calls[0].init.headers as Record<string, string>).Authorization;
    ok(authorization.startsWith("Basic "));
    equal(atob(authorization.slice("Basic ".length)), "bot@example.com:app-password");
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: tanpa token / workspace kosong → error tanpa jaringan", async () => {
  const calls = stubFetch([{ status: 200, body: {} }]);
  try {
    const noToken = await createBitbucketPullRequest(
      { ...BITBUCKET, token: "" },
      { title: "J", head: "f", base: "main" },
    );
    equal(noToken.ok, false);
    if (!noToken.ok) ok(noToken.error.includes("Token Bitbucket belum diisi"));

    const noRepo = await listBitbucketPullRequests({ ...BITBUCKET, workspace: undefined });
    equal(noRepo.ok, false);
    if (!noRepo.ok) ok(noRepo.error.includes("Workspace/repo Bitbucket belum diisi"));
    equal(calls.length, 0);
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: getBitbucketPullRequest menghitung checks dari statuses", async () => {
  stubFetch([
    {
      status: 200,
      body: {
        id: 42,
        title: "PR",
        state: "OPEN",
        source: { branch: { name: "feature/x" }, commit: { hash: "sha42" } },
        destination: { branch: { name: "main" } },
      },
    },
    {
      status: 200,
      body: {
        values: [
          { key: "build", name: "build", state: "SUCCESSFUL" },
          { key: "test", name: "test", state: "FAILED" },
          { key: "lint", name: "lint", state: "INPROGRESS" },
        ],
      },
    },
  ]);
  try {
    const res = await getBitbucketPullRequest(BITBUCKET, 42);
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data.mergeable, true);
      equal(res.data.mergeableState, "clean");
      equal(res.data.checks.state, "failure");
      equal(res.data.checks.total, 3);
      equal(res.data.checks.passed, 1);
      equal(res.data.checks.failed, 1);
      equal(res.data.checks.pending, 1);
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: list memfilter state + source branch", async () => {
  const calls = stubFetch([{
    status: 200,
    body: {
      values: [{
        id: 42,
        state: "MERGED",
        merge_commit: { hash: "m1" },
        source: { branch: { name: "feature/x" } },
      }],
    },
  }]);
  try {
    const res = await listBitbucketPullRequests(BITBUCKET, { head: "feature/x", state: "all" });
    equal(res.ok, true);
    if (res.ok) {
      equal(res.data[0].merged, true);
      equal(res.data[0].state, "merged");
    }
    const url = new URL(calls[0].url);
    equal(url.pathname, "/2.0/repositories/acme/app/pullrequests");
    equal(url.searchParams.get("q"), 'source.branch.name="feature/x"');
    equal(url.searchParams.get("pagelen"), "10");
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: withChecks + checks report mengambil status gagal", async () => {
  stubFetch([
    {
      status: 200,
      body: {
        values: [{
          id: 7,
          state: "OPEN",
          source: { branch: { name: "f" }, commit: { hash: "sha7" } },
        }],
      },
    },
    { status: 200, body: { values: [{ state: "SUCCESSFUL" }] } },
  ]);
  try {
    const rows = await listBitbucketPullRequestsWithChecks(BITBUCKET);
    equal(rows.ok, true);
    if (rows.ok) {
      equal(rows.data[0].checks.state, "success");
      equal(rows.data[0].mergeable, true);
    }
  } finally {
    restoreFetch();
  }

  stubFetch([
    {
      status: 200,
      body: { id: 7, state: "OPEN", source: { commit: { hash: "sha7" } } },
    },
    {
      status: 200,
      body: {
        values: [{
          key: "pipeline",
          name: "pipeline",
          state: "FAILED",
          url: "https://bb/status/1",
          description: "Unit test gagal",
        }],
      },
    },
  ]);
  try {
    const report = await getBitbucketChecksReport(BITBUCKET, 7);
    equal(report.ok, true);
    if (report.ok) {
      equal(report.data.checks.state, "failure");
      equal(report.data.failed.length, 1);
      equal(report.data.failed[0].name, "pipeline");
      equal(report.data.failed[0].title, "Unit test gagal");
      equal(report.data.failed[0].url, "https://bb/status/1");
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: merge memakai merge_strategy sesuai metode", async () => {
  const cases: Array<{ method: "merge" | "squash" | "rebase"; expect: string }> = [
    { method: "merge", expect: "merge_commit" },
    { method: "squash", expect: "squash" },
    { method: "rebase", expect: "fast_forward" },
  ];
  try {
    for (const item of cases) {
      const calls = stubFetch([{
        status: 200,
        body: { id: 42, state: "MERGED", merge_commit: { hash: "abc" } },
      }]);
      const res = await mergeBitbucketPullRequest(BITBUCKET, 42, { method: item.method });
      equal(res.ok, true);
      if (res.ok) {
        equal(res.data.merged, true);
        equal(res.data.sha, "abc");
      }
      equal(jsonBody(calls[0].init).merge_strategy, item.expect);
      ok(calls[0].url.endsWith("/pullrequests/42/merge"));
      restoreFetch();
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("bitbucket: komentar inline dipetakan ke kind review", async () => {
  stubFetch([{
    status: 200,
    body: {
      values: [
        {
          id: 2,
          created_on: "2026-01-02T00:00:00Z",
          content: { raw: "Pakai early return" },
          user: { display_name: "Alice" },
          inline: { path: "src/app.ts", to: 12 },
          links: { html: { href: "https://bb/c/2" } },
        },
        {
          id: 1,
          created_on: "2026-01-01T00:00:00Z",
          content: { raw: "LGTM" },
          user: { nickname: "bob" },
        },
      ],
    },
  }]);
  try {
    const res = await listBitbucketPullRequestComments(BITBUCKET, 42);
    equal(res.ok, true);
    if (res.ok) {
      deepEqual(res.data.map((item) => item.id), [1, 2]);
      equal(res.data[0].kind, "issue");
      equal(res.data[0].author, "bob");
      equal(res.data[1].kind, "review");
      equal(res.data[1].path, "src/app.ts");
      equal(res.data[1].line, 12);
      equal(res.data[1].author, "Alice");
    }
  } finally {
    restoreFetch();
  }
});

Deno.test("code-host: adapter GitLab & Bitbucket melaporkan requestKind + configError", () => {
  const gitlab = createGitlabCodeHost(GITLAB);
  equal(gitlab.provider, "gitlab");
  equal(gitlab.requestKind, "MR");
  equal(gitlab.isReady(), true);
  equal(gitlab.defaultBranch(), "main");

  const gitlabBroken = createGitlabCodeHost({ ...GITLAB, token: "" });
  equal(gitlabBroken.isReady(), false);
  ok(gitlabBroken.configError()?.includes("Token GitLab belum diisi"));

  const bitbucket = createBitbucketCodeHost(BITBUCKET);
  equal(bitbucket.provider, "bitbucket");
  equal(bitbucket.requestKind, "PR");
  equal(bitbucket.isReady(), true);

  const bitbucketBroken = createBitbucketCodeHost({ ...BITBUCKET, repo: undefined });
  equal(bitbucketBroken.isReady(), false);
  ok(bitbucketBroken.configError()?.includes("Workspace/repo Bitbucket belum diisi"));
});

/* -------------------------------------------------------------------------- *
 * Resolusi provider + route
 * -------------------------------------------------------------------------- */

interface ProviderSeed {
  kind: "github" | "gitlab" | "bitbucket";
  config: Record<string, unknown>;
}

const GITHUB_SEED: ProviderSeed = {
  kind: "github",
  config: { baseUrl: "https://api.github.com", org: "acme", repo: "app", token: "ghp_x" },
};

const GITLAB_SEED: ProviderSeed = { kind: "gitlab", config: { ...GITLAB } };

async function projectWith(name: string, integrations: ProviderSeed[]): Promise<string> {
  const project = await db.createProject({ id: crypto.randomUUID(), name });
  for (const item of integrations) {
    await db.upsertIntegration({
      id: crypto.randomUUID(),
      projectId: project.id,
      kind: item.kind,
      mode: "api",
      config: item.config,
    });
  }
  return project.id;
}

Deno.test("code-host: resolveCodeHost mengikuti setting → fallback urutan", async () => {
  const projectId = await projectWith("Resolusi Provider", [GITHUB_SEED, GITLAB_SEED]);

  equal(await activeCodeHostProvider(projectId), "github");
  const github = await resolveCodeHost(projectId);
  equal(github.ok, true);
  if (github.ok) equal(github.value.provider, "github");

  await writeCodeHostProvider(projectId, "gitlab");
  equal(await activeCodeHostProvider(projectId), "gitlab");
  const gitlab = await resolveCodeHost(projectId);
  if (gitlab.ok) {
    equal(gitlab.value.provider, "gitlab");
    equal(gitlab.value.integration.requestKind, "MR");
  }

  // Override eksplisit menang atas setelan project.
  equal(await activeCodeHostProvider(projectId, "github"), "github");

  // Setting yang integrasinya tidak ada → fallback ke urutan default.
  const onlyGithub = await projectWith("Hanya GitHub", [GITHUB_SEED]);
  await writeCodeHostProvider(onlyGithub, "bitbucket");
  equal(await activeCodeHostProvider(onlyGithub), "github");

  const none = await projectWith("Tanpa Integrasi", []);
  const missing = await resolveCodeHost(none);
  equal(missing.ok, false);
  if (!missing.ok) ok(missing.error.includes("belum diatur"));
});

Deno.test("code-host route: GET/POST /api/projects/:id/code-host", async () => {
  const projectId = await projectWith("Code Host Route", [GITLAB_SEED]);

  const state = await handleGithubPrRequest(authed(`/api/projects/${projectId}/code-host`));
  equal(state!.status, 200);
  const payload = (await state!.json()) as {
    active: string;
    providers: Array<{ provider: string; configured: boolean; ready: boolean }>;
  };
  equal(payload.active, "gitlab");
  equal(payload.providers.find((item) => item.provider === "gitlab")?.ready, true);
  equal(payload.providers.find((item) => item.provider === "github")?.configured, false);

  const saved = await handleGithubPrRequest(
    authed(`/api/projects/${projectId}/code-host`, {
      method: "POST",
      body: JSON.stringify({ provider: "bitbucket" }),
    }),
  );
  equal(saved!.status, 200);
  equal(((await saved!.json()) as { active: string }).active, "bitbucket");

  const invalid = await handleGithubPrRequest(
    authed(`/api/projects/${projectId}/code-host`, {
      method: "POST",
      body: JSON.stringify({ provider: "sourceforge" }),
    }),
  );
  equal(invalid!.status, 400);

  const unknown = await handleGithubPrRequest(
    authed("/api/projects/tidak-ada/code-host"),
  );
  equal(unknown!.status, 404);

  const noAuth = await handleGithubPrRequest(
    new Request(`http://127.0.0.1/api/projects/${projectId}/code-host`),
  );
  equal(noAuth!.status, 401);
});

Deno.test("code-host route: project GitLab membuat MR + menautkan ke tiket", async () => {
  const projectId = await projectWith("GitLab Route", [
    { kind: "gitlab", config: { ...GITLAB, token: "glpat_project" } },
  ]);

  const ticket = await db.createLocalTicket(projectId, {
    title: "Tiket dengan MR",
    description: "Catatan awal",
    status: "In Progress",
    type: "Story",
  });

  const calls = stubFetch([{
    status: 201,
    body: {
      iid: 15,
      web_url: "https://gitlab.com/group/app/-/merge_requests/15",
      title: "Alur MR",
      state: "opened",
      source_branch: "feature/mr",
      target_branch: "main",
    },
  }]);
  try {
    const res = await handleGithubPrRequest(
      authed(`/api/projects/${projectId}/code-host/pull-request`, {
        method: "POST",
        body: JSON.stringify({
          title: "Alur MR",
          head: "feature/mr",
          base: "main",
          ticketId: ticket.id,
        }),
      }),
    );
    equal(res!.status, 200);
    const payload = (await res!.json()) as {
      provider: string;
      requestKind: string;
      pr_url: string;
      pullRequest: { number: number };
      ticket?: { key: string; updated: boolean };
    };
    equal(payload.provider, "gitlab");
    equal(payload.requestKind, "MR");
    equal(payload.pr_url, "https://gitlab.com/group/app/-/merge_requests/15");
    equal(payload.pullRequest.number, 15);
    equal(payload.ticket?.updated, true);

    const sent = jsonBody(calls[0].init);
    equal(sent.source_branch, "feature/mr");
    equal(sent.target_branch, "main");
    equal(
      (calls[0].init.headers as Record<string, string>)["PRIVATE-TOKEN"],
      "glpat_project",
    );

    const updated = await db.getLocalTicket(ticket.id);
    ok(updated?.description.includes("https://gitlab.com/group/app/-/merge_requests/15"));
  } finally {
    restoreFetch();
  }
});

Deno.test("code-host route: PR Inbox project GitLab (list, checks, merge, comments)", async () => {
  const projectId = await projectWith("GitLab Inbox", [
    { kind: "gitlab", config: { ...GITLAB } },
  ]);
  const base = `/api/projects/${projectId}/code-host/pulls`;

  stubFetch([
    {
      status: 200,
      body: [{
        iid: 7,
        web_url: "https://gitlab.com/group/app/-/merge_requests/7",
        title: "MR inbox",
        state: "opened",
        has_conflicts: false,
        detailed_merge_status: "mergeable",
        source_branch: "feature/inbox",
        target_branch: "main",
      }],
    },
    { status: 200, body: [{ id: 5, status: "success" }] },
  ]);
  try {
    const list = await handleGithubPrRequest(authed(base));
    equal(list!.status, 200);
    const payload = (await list!.json()) as {
      provider: string;
      pullRequests: Array<{ number: number; checks: { state: string }; mergeable: boolean }>;
    };
    equal(payload.provider, "gitlab");
    equal(payload.pullRequests[0].number, 7);
    equal(payload.pullRequests[0].checks.state, "success");
    equal(payload.pullRequests[0].mergeable, true);
  } finally {
    restoreFetch();
  }

  const calls = stubFetch([{
    status: 200,
    body: { iid: 7, state: "merged", merge_commit_sha: "m7" },
  }]);
  try {
    const res = await handleGithubPrRequest(
      authed(`${base}/7/merge`, { method: "POST", body: JSON.stringify({ method: "squash" }) }),
    );
    equal(res!.status, 200);
    const payload = (await res!.json()) as { merge: { merged: boolean; sha: string } };
    equal(payload.merge.merged, true);
    equal(payload.merge.sha, "m7");
    equal(jsonBody(calls[0].init).squash, true);
    ok(calls[0].url.endsWith("/merge_requests/7/merge"));
  } finally {
    restoreFetch();
  }

  stubFetch([{
    status: 200,
    body: [{ id: 1, body: "Tolong dirapikan", author: { username: "alice" } }],
  }]);
  try {
    const res = await handleGithubPrRequest(authed(`${base}/7/comments`));
    equal(res!.status, 200);
    const payload = (await res!.json()) as { comments: Array<{ body: string }> };
    equal(payload.comments[0].body, "Tolong dirapikan");
  } finally {
    restoreFetch();
  }
});

Deno.test("code-host route: ?provider= tetap bisa memaksa provider lain", async () => {
  const projectId = await projectWith("Override Provider", [GITHUB_SEED, GITLAB_SEED]);

  stubFetch([{ status: 200, body: [{ iid: 3, state: "opened" }] }]);
  try {
    const res = await handleGithubPrRequest(
      authed(`/api/projects/${projectId}/code-host/pulls?provider=gitlab`),
    );
    equal(res!.status, 200);
    const payload = (await res!.json()) as { provider: string };
    equal(payload.provider, "gitlab");
  } finally {
    restoreFetch();
  }
});

Deno.test({
  name: "code-host: cleanup",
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
