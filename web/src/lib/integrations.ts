export interface FieldDef {
  key: string;
  label: string;
  placeholder?: string;
  type?: "select" | "password";
  options?: string[];
  secret?: boolean;
}

export interface SingletonDef {
  kind: string;
  label: string;
  fields: FieldDef[];
}

export const SINGLETONS: SingletonDef[] = [
  {
    kind: "docmost",
    label: "Docmost (PRD)",
    fields: [
      { key: "baseUrl", label: "Base URL", placeholder: "https://docmost.example.com" },
      {
        key: "apiToken",
        label: "API Token",
        placeholder: "docmost bearer token",
        type: "password",
        secret: true,
      },
      {
        key: "spaceId",
        label: "Space ID (id, bukan nama)",
        placeholder: "UUID space — kosongkan bila hanya ada 1 space",
      },
    ],
  },
  {
    kind: "notion",
    label: "Notion",
    fields: [
      {
        key: "apiToken",
        label: "Internal Integration Token",
        placeholder: "ntn_… or secret_…",
        type: "password",
        secret: true,
      },
      {
        key: "parentPageId",
        label: "Parent Page ID (opsional)",
        placeholder: "UUID halaman akar — kosongkan untuk search workspace",
      },
    ],
  },
  {
    kind: "confluence",
    label: "Confluence Cloud",
    fields: [
      {
        key: "baseUrl",
        label: "Base URL",
        placeholder: "https://acme.atlassian.net/wiki",
      },
      { key: "email", label: "Email", placeholder: "bot@example.com" },
      {
        key: "apiToken",
        label: "API Token",
        placeholder: "atlassian api token",
        type: "password",
        secret: true,
      },
      {
        key: "spaceKey",
        label: "Space Key (opsional)",
        placeholder: "PROJ — kosongkan untuk daftar semua space",
      },
    ],
  },
  {
    kind: "jira",
    label: "Jira (Board)",
    fields: [
      { key: "baseUrl", label: "Base URL", placeholder: "https://acme.atlassian.net" },
      {
        key: "deployment",
        label: "Deployment",
        type: "select",
        options: ["cloud", "data-center"],
      },
      { key: "cloudId", label: "Cloud ID (OAuth 3LO)", placeholder: "xxxxxxxx" },
      { key: "projectKey", label: "Project Key", placeholder: "PROJ" },
      { key: "email", label: "Email", placeholder: "bot@example.com" },
      {
        key: "apiToken",
        label: "API Token",
        placeholder: "jira api token",
        type: "password",
        secret: true,
      },
    ],
  },
  {
    kind: "clickup",
    label: "ClickUp (Board)",
    fields: [
      {
        key: "apiToken",
        label: "API Token",
        placeholder: "pk_…",
        type: "password",
        secret: true,
      },
      {
        key: "listId",
        label: "List ID",
        placeholder: "901234567 — wajib untuk board & sync",
      },
      {
        key: "teamId",
        label: "Team / Workspace ID (opsional)",
        placeholder: "digunakan saat test koneksi",
      },
      {
        key: "spaceId",
        label: "Space ID (opsional)",
        placeholder: "referensi hierarki",
      },
      {
        key: "folderId",
        label: "Folder ID (opsional)",
        placeholder: "referensi hierarki",
      },
      {
        key: "baseUrl",
        label: "App Base URL (opsional)",
        placeholder: "https://app.clickup.com",
      },
    ],
  },
  {
    kind: "linear",
    label: "Linear (Board)",
    fields: [
      {
        key: "apiKey",
        label: "API Key",
        placeholder: "lin_api_… (header Authorization, tanpa Bearer)",
        type: "password",
        secret: true,
      },
      {
        key: "teamId",
        label: "Team ID",
        placeholder: "UUID team — wajib untuk list, create, dan transisi",
      },
      {
        key: "projectId",
        label: "Project ID (opsional)",
        placeholder: "UUID project untuk issue baru",
      },
    ],
  },
  {
    kind: "github",
    label: "GitHub (Code)",
    fields: [
      { key: "baseUrl", label: "Base URL", placeholder: "https://api.github.com" },
      { key: "org", label: "Org", placeholder: "acme" },
      { key: "repo", label: "Repo", placeholder: "storefront" },
      { key: "defaultBranch", label: "Default Branch", placeholder: "main" },
      {
        key: "token",
        label: "Token",
        placeholder: "ghp_… or app token",
        type: "password",
        secret: true,
      },
    ],
  },
  {
    kind: "gitlab",
    label: "GitLab (Code)",
    fields: [
      {
        key: "baseUrl",
        label: "Base URL",
        placeholder: "https://gitlab.com (atau GitLab self-hosted)",
      },
      {
        key: "projectId",
        label: "Project ID / path",
        placeholder: "12345 atau group/project",
      },
      { key: "defaultBranch", label: "Default Branch", placeholder: "main" },
      {
        key: "token",
        label: "Token",
        placeholder: "glpat-… (scope api)",
        type: "password",
        secret: true,
      },
    ],
  },
  {
    kind: "bitbucket",
    label: "Bitbucket (Code)",
    fields: [
      {
        key: "baseUrl",
        label: "Base URL",
        placeholder: "https://api.bitbucket.org/2.0",
      },
      { key: "workspace", label: "Workspace", placeholder: "acme" },
      { key: "repo", label: "Repo slug", placeholder: "storefront" },
      { key: "defaultBranch", label: "Default Branch", placeholder: "main" },
      {
        key: "username",
        label: "Username (app password, opsional)",
        placeholder: "akun Atlassian — kosongkan untuk access token",
      },
      {
        key: "token",
        label: "Access token / app password",
        placeholder: "ATBB… atau app password",
        type: "password",
        secret: true,
      },
    ],
  },
];

export const PROVIDER_FIELDS: FieldDef[] = [
  { key: "name", label: "Name", placeholder: "Anthropic Cloud" },
  { key: "provider", label: "Provider", placeholder: "openai | anthropic | ollama" },
  { key: "model", label: "Model", placeholder: "claude-sonnet-4" },
  { key: "baseUrl", label: "Base URL", placeholder: "https://api.anthropic.com/v1" },
  {
    key: "apiKey",
    label: "API Key",
    placeholder: "sk-ant-…",
    type: "password",
    secret: true,
  },
];
