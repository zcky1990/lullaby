import { describe, expect, it } from "vitest";
import {
  CODE_HOST_PROVIDERS,
  codeHostIsKnown,
  codeHostLabel,
  codeHostRequestKind,
  type CodeHostProviderStatus,
  readyCodeHostProviders,
} from "./code-host";

const providers: CodeHostProviderStatus[] = [
  { provider: "github", configured: true, ready: false, error: "Token GitHub belum diisi." },
  { provider: "gitlab", configured: true, ready: true, error: null },
  { provider: "bitbucket", configured: false, ready: false, error: null },
];

describe("codeHostLabel", () => {
  it("maps providers to display names", () => {
    expect(codeHostLabel("github")).toBe("GitHub");
    expect(codeHostLabel("gitlab")).toBe("GitLab");
    expect(codeHostLabel("bitbucket")).toBe("Bitbucket");
  });

  it("falls back to GitHub when the provider is unknown", () => {
    expect(codeHostLabel(null)).toBe("GitHub");
    expect(codeHostLabel(undefined)).toBe("GitHub");
  });
});

describe("codeHostRequestKind", () => {
  it("uses MR for GitLab and PR for GitHub/Bitbucket", () => {
    expect(codeHostRequestKind("gitlab")).toBe("MR");
    expect(codeHostRequestKind("github")).toBe("PR");
    expect(codeHostRequestKind("bitbucket")).toBe("PR");
    expect(codeHostRequestKind(null)).toBe("PR");
  });
});

describe("codeHostIsKnown", () => {
  it("accepts only the supported providers", () => {
    expect(CODE_HOST_PROVIDERS).toEqual(["github", "gitlab", "bitbucket"]);
    expect(codeHostIsKnown("gitlab")).toBe(true);
    expect(codeHostIsKnown("sourceforge")).toBe(false);
    expect(codeHostIsKnown(undefined)).toBe(false);
  });
});

describe("readyCodeHostProviders", () => {
  it("lists providers whose integration is configured and ready", () => {
    expect(readyCodeHostProviders(providers)).toEqual(["gitlab"]);
  });

  it("handles missing payloads", () => {
    expect(readyCodeHostProviders(undefined)).toEqual([]);
    expect(readyCodeHostProviders([])).toEqual([]);
  });
});
