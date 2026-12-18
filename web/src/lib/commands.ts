/**
 * NEXT-13 (LOCAL-F7E518) — bus eksekusi command.
 *
 * Registry keybinding (`lib/keybindings.ts`) dan Command Palette sama-sama
 * memanggil `runCommand(id)`. Handler-nya didaftarkan oleh pemilik state:
 *
 * - aksi yang cukup lewat DOM/API → `lib/command-actions.ts` (dipasang di `main.tsx`),
 * - aksi yang butuh state shell (`App.tsx` punya tab, project, chat) →
 *   `registerCommandHandler` di dalam `useEffect` komponen pemiliknya.
 *
 * Tidak ada import ke React/DOM di sini supaya modul bisa diuji murni.
 */

export type CommandArgs = Record<string, unknown>;

export type CommandHandler = (args?: CommandArgs) => void | Promise<void>;

const handlers = new Map<string, CommandHandler>();

/** Daftarkan handler untuk satu command id. Pendaftar terakhir yang menang. */
export function registerCommandHandler(id: string, handler: CommandHandler): () => void {
  handlers.set(id, handler);
  return () => {
    if (handlers.get(id) === handler) handlers.delete(id);
  };
}

export function hasCommandHandler(id: string): boolean {
  return handlers.has(id);
}

export function listCommandHandlers(): string[] {
  return [...handlers.keys()].sort();
}

/** Jalankan command. Melempar kalau handler belum terdaftar. */
export async function runCommand(id: string, args?: CommandArgs): Promise<void> {
  const handler = handlers.get(id);
  if (!handler) throw new Error(`command_not_registered: ${id}`);
  await handler(args);
}

/** Dipakai test: kosongkan seluruh handler. */
export function resetCommandHandlers(): void {
  handlers.clear();
}
