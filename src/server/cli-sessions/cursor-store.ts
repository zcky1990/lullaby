import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fileExists } from "./paths.ts";
import {
  contentToText,
  extractUserQuery,
  previewFromText,
  titleFromText,
  workspaceFromUserInfo,
} from "./text.ts";
import type { CliSessionMessage } from "./types.ts";

const MAX_BLOBS = 400;
const MAX_MESSAGES = 200;

export interface CursorStoreMeta {
  name: string | null;
  createdAtMs: number | null;
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return new TextEncoder().encode(value);
  return null;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function decodeCursorMetaValue(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  const decoded = hexToBytes(raw);
  const text = decoded ? new TextDecoder().decode(decoded) : raw;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function parseJsonBlob(data: unknown): Record<string, unknown> | null {
  const bytes = asBytes(data);
  if (!bytes || bytes.length === 0) return null;
  if (bytes[0] !== 0x7b && bytes[0] !== 0x5b) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function hashesInBlob(data: unknown, known: Set<string>): string[] {
  const bytes = asBytes(data);
  if (!bytes || bytes.length < 32) return [];
  const ids: string[] = [];
  for (let i = 0; i + 32 <= bytes.length; i++) {
    const hex = toHex(bytes.subarray(i, i + 32));
    if (known.has(hex) && ids[ids.length - 1] !== hex) ids.push(hex);
  }
  return ids;
}

function openReadonly(path: string): DatabaseSync | null {
  try {
    return new DatabaseSync(path, { readOnly: true });
  } catch {
    try {
      return new DatabaseSync(path);
    } catch {
      return null;
    }
  }
}

export async function readCursorStore(sessionDir: string): Promise<{
  meta: CursorStoreMeta;
  messages: CliSessionMessage[];
  workspacePath: string | null;
}> {
  const empty = {
    meta: { name: null, createdAtMs: null },
    messages: [] as CliSessionMessage[],
    workspacePath: null as string | null,
  };
  const dbPath = join(sessionDir, "store.db");
  if (!(await fileExists(dbPath))) return empty;
  const db = openReadonly(dbPath);
  if (!db) return empty;
  try {
    const metaRow = db.prepare("SELECT value FROM meta WHERE key = ?").get("0") as
      | { value?: unknown }
      | undefined;
    const decoded = decodeCursorMetaValue(metaRow?.value);
    const name = typeof decoded?.name === "string" ? decoded.name.trim() : "";
    const createdAtMs = typeof decoded?.createdAt === "number" ? decoded.createdAt : null;
    const blobs = db.prepare("SELECT id, data FROM blobs").all() as Array<
      { id: string; data: unknown }
    >;
    const byId = new Map<string, unknown>();
    for (const row of blobs.slice(0, MAX_BLOBS)) {
      if (typeof row.id === "string") byId.set(row.id, row.data);
    }
    const known = new Set(byId.keys());
    const ordered: string[] = [];
    const seen = new Set<string>();
    const visit = (id: string) => {
      if (seen.has(id) || !byId.has(id)) return;
      seen.add(id);
      ordered.push(id);
      for (const child of hashesInBlob(byId.get(id), known)) visit(child);
    };
    const root = typeof decoded?.latestRootBlobId === "string" ? decoded.latestRootBlobId : "";
    if (root) visit(root);
    for (const id of known) visit(id);

    const messages: CliSessionMessage[] = [];
    let workspacePath: string | null = null;
    for (const id of ordered) {
      const obj = parseJsonBlob(byId.get(id));
      if (!obj) continue;
      const role = obj.role;
      if (role !== "user" && role !== "assistant") continue;
      const raw = contentToText(obj.content);
      if (role === "user" && !workspacePath) workspacePath = workspaceFromUserInfo(raw);
      const content = role === "user" ? extractUserQuery(raw) : raw.trim();
      if (!content) continue;
      messages.push({ role, content });
      if (messages.length >= MAX_MESSAGES) break;
    }

    return {
      meta: {
        name: name && name !== "New Agent" ? name : null,
        createdAtMs,
      },
      messages,
      workspacePath,
    };
  } finally {
    db.close();
  }
}

export function summarizeCursorMessages(
  messages: CliSessionMessage[],
  named: string | null,
): { title: string; preview: string } {
  const firstUser = messages.find((item) => item.role === "user")?.content ?? "";
  const namedTitle = named ? titleFromText(named, "") : "";
  const title = namedTitle || titleFromText(firstUser, "New Agent");
  const preview = previewFromText(firstUser || namedTitle);
  return { title, preview };
}
