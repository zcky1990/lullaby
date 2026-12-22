import { z } from "zod";
import { getLlmProvider } from "../db/db.ts";
import {
  BitbucketConfig,
  ClickUpConfig,
  ConfluenceConfig,
  DocmostConfig,
  GithubConfig,
  GitlabConfig,
  type IntegrationInput,
  JiraConfig,
  LinearConfig,
  NotionConfig,
} from "../config/schema.ts";
import { testBitbucket } from "./bitbucket.ts";
import { testClickUp } from "./clickup.ts";
import { testConfluence } from "./confluence.ts";
import { testDocmost } from "./docmost.ts";
import { testGithub } from "./github.ts";
import { testGitlab } from "./gitlab.ts";
import { request, type TestResult, truncate } from "./http.ts";
import { testJira } from "./jira.ts";
import { testLinear } from "./linear.ts";
import { testNotion } from "./notion.ts";

const optionalBaseUrl = z.preprocess(
  (value) => (value === "" || value == null ? undefined : value),
  z
    .string()
    .trim()
    .url()
    .refine((v) => /^https?:\/\//i.test(v), { message: "URL harus http(s)" })
    .optional(),
);

const LlmConfig = z.object({
  baseUrl: optionalBaseUrl,
  provider: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
  providerId: z.string().optional(),
  command: z.string().optional(),
});

function invalid(error: z.ZodError): TestResult {
  return {
    ok: false,
    message: "Konfigurasi tidak valid.",
    detail: error.issues,
    latencyMs: 0,
  };
}

async function testLlm(cfg: z.infer<typeof LlmConfig>): Promise<TestResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let apiKey = cfg.apiKey?.trim() || "";
  if (!apiKey && cfg.providerId) {
    try {
      apiKey = (await getLlmProvider(cfg.providerId))?.api_key?.trim() || "";
    } catch {
      apiKey = "";
    }
  }
  if ((cfg.provider ?? "openai").toLowerCase() === "cursor") {
    return {
      ok: false,
      message:
        "Provider Cursor SDK telah dihapus. Gunakan cursor-cli, OpenAI, Anthropic, atau provider OpenAI-compatible.",
      latencyMs: elapsed(),
    };
  }
  const providerName = (cfg.provider ?? "openai").toLowerCase();
  if (providerName === "cursor-cli" || providerName === "antigravity-cli") {
    const { testCliProvider } = await import("../server/chat/cli-provider.ts");
    return await testCliProvider({
      provider: providerName,
      command: cfg.command,
      apiKey,
      providerId: cfg.providerId,
    });
  }
  if (!cfg.baseUrl) {
    return { ok: false, message: "Base URL provider LLM belum diisi.", latencyMs: elapsed() };
  }
  const base = cfg.baseUrl.replace(/\/+$/, "");
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await request(`${base}/models`, { method: "GET", headers });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: "Provider LLM merespons.",
        latencyMs: elapsed(),
      };
    }
    return {
      ok: false,
      status: res.status,
      message: `Provider LLM merespons HTTP ${res.status}.`,
      detail: truncate(res.text),
      latencyMs: elapsed(),
    };
  } catch (error) {
    return {
      ok: false,
      message: `Gagal menghubungi LLM: ${(error as Error).message}`,
      latencyMs: elapsed(),
    };
  }
}

export async function testIntegration(input: IntegrationInput): Promise<TestResult> {
  switch (input.kind) {
    case "docmost": {
      const parsed = DocmostConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testDocmost(parsed.data);
    }
    case "notion": {
      const parsed = NotionConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testNotion(parsed.data);
    }
    case "confluence": {
      const parsed = ConfluenceConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testConfluence(parsed.data);
    }
    case "jira": {
      const parsed = JiraConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testJira(parsed.data);
    }
    case "clickup": {
      const parsed = ClickUpConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testClickUp(parsed.data);
    }
    case "linear": {
      const parsed = LinearConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testLinear(parsed.data);
    }
    case "github": {
      const parsed = GithubConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testGithub(parsed.data);
    }
    case "gitlab": {
      const parsed = GitlabConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testGitlab(parsed.data);
    }
    case "bitbucket": {
      const parsed = BitbucketConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testBitbucket(parsed.data);
    }
    case "llm": {
      const parsed = LlmConfig.safeParse(input.config);
      if (!parsed.success) return invalid(parsed.error);
      return await testLlm(parsed.data);
    }
  }
}
