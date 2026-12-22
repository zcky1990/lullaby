import { basename, dirname, join, resolve, sep } from "node:path";

import type { CliSessionRoots } from "./types.ts";

const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function homeDir(): string {
  return Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? "";
}

function envDir(name: string, fallback: string): string {
  const override = Deno.env.get(name)?.trim();
  return override ? resolve(override) : fallback;
}

export function cliSessionRoots(): CliSessionRoots {
  const home = homeDir();
  return {
    cursorChats: envDir("RND_CURSOR_CHATS_DIR", home ? resolve(home, ".cursor", "chats") : ""),
    cursorProjects: envDir(
      "RND_CURSOR_PROJECTS_DIR",
      home ? resolve(home, ".cursor", "projects") : "",
    ),
    antigravityCli: envDir(
      "RND_ANTIGRAVITY_CLI_DIR",
      home ? resolve(home, ".gemini", "antigravity-cli") : "",
    ),
    antigravity: envDir(
      "RND_ANTIGRAVITY_DIR",
      home ? resolve(home, ".gemini", "antigravity") : "",
    ),
  };
}

export function isSafeSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

export function isInsideRoot(root: string, target: string): boolean {
  if (!root) return false;
  const base = resolve(root);
  const path = resolve(target);
  return path === base || path.startsWith(base + sep);
}

export async function dirExists(path: string): Promise<boolean> {
  if (!path) return false;
  try {
    return (await Deno.stat(path)).isDirectory;
  } catch {
    return false;
  }
}

export async function fileExists(path: string): Promise<boolean> {
  if (!path) return false;
  try {
    return (await Deno.stat(path)).isFile;
  } catch {
    return false;
  }
}

export function normalizeFsPath(path: string): string {
  const value = path.trim();
  if (!value) return "";
  const resolved = resolve(value);
  const missing: string[] = [];
  let probe = resolved;
  while (true) {
    try {
      const real = Deno.realPathSync(probe);
      return missing.length === 0 ? real : join(real, ...missing.reverse());
    } catch {
      const parent = dirname(probe);
      if (parent === probe) return resolved;
      missing.push(basename(probe));
      probe = parent;
    }
  }
}

export function pathBelongsTo(roots: string[], candidate: string | null): boolean {
  if (!candidate) return false;
  const child = normalizeFsPath(candidate);
  if (!child) return false;
  for (const root of roots) {
    const parent = normalizeFsPath(root);
    if (!parent) continue;
    if (child === parent || child.startsWith(parent + sep)) return true;
  }
  return false;
}

function slugifySegment(name: string): string {
  return name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function pathFromCursorSlug(slug: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(slug)) return null;
  let remaining = slug.replace(/^-+|-+$/g, "");
  if (!remaining) return null;
  let current: string = sep;
  while (remaining) {
    let bestName = "";
    let bestSlug = "";
    try {
      for (const entry of Deno.readDirSync(current)) {
        const childPath = join(current, entry.name);
        let isDir = entry.isDirectory;
        if (!isDir && entry.isSymlink) {
          try {
            isDir = Deno.statSync(childPath).isDirectory;
          } catch {
            isDir = false;
          }
        }
        if (!isDir) continue;
        const childSlug = slugifySegment(entry.name);
        if (!childSlug) continue;
        if (remaining !== childSlug && !remaining.startsWith(`${childSlug}-`)) continue;
        if (childSlug.length > bestSlug.length) {
          bestName = entry.name;
          bestSlug = childSlug;
        }
      }
    } catch {
      return current === sep ? null : current;
    }
    if (!bestName) return current === sep ? null : current;
    current = join(current, bestName);
    remaining = remaining === bestSlug ? "" : remaining.slice(bestSlug.length + 1);
  }
  return current === sep ? null : current;
}

export function fileUriToPath(uri: string): string | null {
  const value = uri.trim();
  if (!value) return null;
  if (value.startsWith("file:")) {
    try {
      return decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  }
  return value;
}
