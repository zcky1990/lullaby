/**
 * Snapshot katalog **minimal** yang ikut dibundel.
 *
 * Dipakai hanya kalau: belum ada snapshot di `app_settings` (first run) DAN
 * `https://models.dev/api.json` tidak bisa dihubungi (offline/air-gapped).
 * Datanya sengaja kecil (± 8 provider populer) supaya bundle tidak membengkak —
 * begitu jaringan tersedia, `loadCatalog()` menggantinya dengan katalog penuh.
 *
 * Bentuk objeknya sama dengan payload models.dev, jadi dibaca lewat
 * `normalizeCatalog()` yang sama (tidak ada jalur parsing kedua).
 */
export const SEED_CATALOG: Record<string, unknown> = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    doc: "https://docs.anthropic.com",
    models: {
      "claude-sonnet-4-5": {
        id: "claude-sonnet-4-5",
        name: "Claude Sonnet 4.5",
        tool_call: true,
        reasoning: true,
        limit: { context: 200000, output: 64000 },
        cost: { input: 3, output: 15 },
      },
      "claude-opus-4-1": {
        id: "claude-opus-4-1",
        name: "Claude Opus 4.1",
        tool_call: true,
        reasoning: true,
        limit: { context: 200000, output: 32000 },
        cost: { input: 15, output: 75 },
      },
      "claude-haiku-4-5": {
        id: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        tool_call: true,
        reasoning: true,
        limit: { context: 200000, output: 32000 },
        cost: { input: 1, output: 5 },
      },
    },
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    env: ["OPENAI_API_KEY"],
    npm: "@ai-sdk/openai",
    doc: "https://platform.openai.com/docs",
    models: {
      "gpt-5": {
        id: "gpt-5",
        name: "GPT-5",
        tool_call: true,
        reasoning: true,
        limit: { context: 400000, output: 128000 },
        cost: { input: 1.25, output: 10 },
      },
      "gpt-5-mini": {
        id: "gpt-5-mini",
        name: "GPT-5 mini",
        tool_call: true,
        reasoning: true,
        limit: { context: 272000, output: 128000 },
        cost: { input: 0.25, output: 2 },
      },
      "gpt-4.1": {
        id: "gpt-4.1",
        name: "GPT-4.1",
        tool_call: true,
        limit: { context: 1047576, output: 32768 },
        cost: { input: 2, output: 8 },
      },
    },
  },
  google: {
    id: "google",
    name: "Google",
    env: ["GOOGLE_GENERATIVE_AI_API_KEY"],
    npm: "@ai-sdk/google",
    doc: "https://ai.google.dev",
    models: {
      "gemini-2.5-pro": {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        tool_call: true,
        reasoning: true,
        limit: { context: 1048576, output: 65536 },
        cost: { input: 1.25, output: 10 },
      },
    },
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://openrouter.ai/api/v1",
    doc: "https://openrouter.ai/docs",
    models: {
      "anthropic/claude-sonnet-4.5": {
        id: "anthropic/claude-sonnet-4.5",
        name: "Claude Sonnet 4.5",
        tool_call: true,
        reasoning: true,
        limit: { context: 200000, output: 64000 },
        cost: { input: 3, output: 15 },
      },
      "openai/gpt-5": {
        id: "openai/gpt-5",
        name: "GPT-5",
        tool_call: true,
        reasoning: true,
        limit: { context: 400000, output: 128000 },
        cost: { input: 1.25, output: 10 },
      },
    },
  },
  groq: {
    id: "groq",
    name: "Groq",
    env: ["GROQ_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.groq.com/openai/v1",
    models: {
      "llama-3.3-70b-versatile": {
        id: "llama-3.3-70b-versatile",
        name: "Llama 3.3 70B",
        tool_call: true,
        limit: { context: 131072, output: 32768 },
        cost: { input: 0.59, output: 0.79 },
      },
    },
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    env: ["DEEPSEEK_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.deepseek.com",
    models: {
      "deepseek-chat": {
        id: "deepseek-chat",
        name: "DeepSeek Chat",
        tool_call: true,
        limit: { context: 131072, output: 8192 },
        cost: { input: 0.28, output: 0.42 },
      },
      "deepseek-reasoner": {
        id: "deepseek-reasoner",
        name: "DeepSeek Reasoner",
        tool_call: true,
        reasoning: true,
        limit: { context: 131072, output: 65536 },
        cost: { input: 0.28, output: 0.42 },
      },
    },
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    env: ["MISTRAL_API_KEY"],
    npm: "@ai-sdk/mistral",
    api: "https://api.mistral.ai/v1",
    models: {
      "mistral-large-latest": {
        id: "mistral-large-latest",
        name: "Mistral Large",
        tool_call: true,
        limit: { context: 131072, output: 32768 },
        cost: { input: 2, output: 6 },
      },
    },
  },
  xai: {
    id: "xai",
    name: "xAI",
    env: ["XAI_API_KEY"],
    npm: "@ai-sdk/xai",
    api: "https://api.x.ai/v1",
    models: {
      "grok-4": {
        id: "grok-4",
        name: "Grok 4",
        tool_call: true,
        reasoning: true,
        limit: { context: 256000, output: 64000 },
        cost: { input: 3, output: 15 },
      },
    },
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    env: [],
    npm: "@ai-sdk/openai-compatible",
    api: "http://localhost:11434/v1",
    models: {
      "llama3.2": {
        id: "llama3.2",
        name: "Llama 3.2",
        tool_call: true,
        limit: { context: 131072, output: 8192 },
      },
    },
  },
};
