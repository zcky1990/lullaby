/**
 * Dialog native (pemilih folder) untuk webview.
 *
 * `pickDirectory()` menerima judul + folder awal dari webview: judul supaya
 * dialog menyebut apa yang sedang dipilih ("folder worktree API" vs "folder
 * collection"), folder awal supaya dialog terbuka di lokasi yang relevan
 * (path yang sudah diisi, atau parent-nya bila folder itu belum ada).
 *
 * Keduanya datang dari webview, jadi dinormalisasi di sini: judul dipotong ke
 * satu baris tanpa karakter kontrol, dan folder awal hanya dipakai bila memang
 * ada (kalau tidak, dialog OS membuka di lokasi default-nya).
 */

/** Judul default dialog folder. */
export const DEFAULT_PICK_TITLE = "Pilih folder";

/** Batas panjang judul dialog (dialog OS memotong jauh di bawah ini). */
const MAX_PICK_TITLE = 120;

function stripControl(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? " " : char;
  }
  return out;
}

/** Judul dialog: satu baris, tanpa kontrol, dibatasi, fallback ke default. */
export function normalizePickTitle(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_PICK_TITLE;
  const cleaned = stripControl(value).replace(/\s+/g, " ").trim().slice(0, MAX_PICK_TITLE).trim();
  return cleaned.length > 0 ? cleaned : DEFAULT_PICK_TITLE;
}

/** Parent dari path apa pun (tanpa menyentuh disk). */
function parentPath(path: string): string | null {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index <= 0) return null;
  const parent = trimmed.slice(0, index);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}/` : parent;
}

/**
 * Folder awal yang benar-benar ada: path itu sendiri bila direktori, lalu
 * parent-nya (kasus umum: user mengetik path worktree yang belum dibuat).
 */
export async function startDirectoryFor(value: unknown): Promise<string | null> {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (await directoryExists(trimmed)) return trimmed;
  const parent = parentPath(trimmed);
  if (parent && await directoryExists(parent)) return parent;
  return null;
}

async function run(command: string, args: string[]): Promise<string | null> {
  try {
    const out = await new Deno.Command(command, {
      args,
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (out.code !== 0) return null;
    const value = new TextDecoder().decode(out.stdout).trim().replace(/\/+$/, "");
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function escapeAppleScript(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapePowerShell(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Buka dialog folder native.
 *
 * `defaultPath` hanya dipakai bila foldernya (atau parent-nya) ada, supaya OS
 * tidak menolak membuka dialog. Mengembalikan `null` bila user membatalkan,
 * dialog tidak tersedia (mis. `zenity` tidak terpasang), atau runtime bukan
 * desktop.
 */
export async function pickDirectory(
  title: unknown = DEFAULT_PICK_TITLE,
  defaultPath?: unknown,
): Promise<string | null> {
  const prompt = normalizePickTitle(title);
  const start = await startDirectoryFor(defaultPath);
  switch (Deno.build.os) {
    case "darwin": {
      const location = start
        ? ` default location POSIX file "${escapeAppleScript(start.replace(/\/+$/, ""))}"`
        : "";
      return await run("osascript", [
        "-e",
        `POSIX path of (choose folder with prompt "${escapeAppleScript(prompt)}"${location})`,
      ]);
    }
    case "windows": {
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
        `$d.Description = '${escapePowerShell(prompt)}'`,
        ...(start ? [`$d.SelectedPath = '${escapePowerShell(start)}'`] : []),
        "if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }",
      ].join("; ");
      return await run("powershell", ["-NoProfile", "-Command", script]);
    }
    default: {
      const args = ["--file-selection", "--directory", `--title=${prompt}`];
      if (start) args.push(`--filename=${start.replace(/\/+$/, "")}/`);
      return await run("zenity", args);
    }
  }
}

export async function directoryExists(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isDirectory;
  } catch {
    return false;
  }
}
