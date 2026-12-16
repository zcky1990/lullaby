import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";

/**
 * VSX-4 (LOCAL-ED2D61) — setelan simpan editor.
 *
 * Beda dengan opsi tampilan editor (VSX-5, `lib/monaco-settings`), setelan ini
 * hidup di `app_settings` server (`editor_format_on_save`) karena dibaca jalur
 * simpan di shell, bukan saat editor dibuat. Nilainya di-cache di sini supaya
 * `Cmd/Ctrl+S` tidak perlu menunggu round-trip setelah pemuatan pertama.
 */
export interface EditorSaveSettings {
  /** Format dokumen dulu sebelum konten dikirim ke `PUT /files/content`. */
  formatOnSave: boolean;
}

export const DEFAULT_EDITOR_SAVE_SETTINGS: EditorSaveSettings = { formatOnSave: false };

type Listener = () => void;

const listeners = new Set<Listener>();
let snapshot: EditorSaveSettings = DEFAULT_EDITOR_SAVE_SETTINGS;

function publish(next: EditorSaveSettings): void {
  if (next.formatOnSave === snapshot.formatOnSave) return;
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/** Snapshot stabil untuk `useSyncExternalStore`. */
export function readEditorSaveSettings(): EditorSaveSettings {
  return snapshot;
}

export function subscribeEditorSaveSettings(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let loading: Promise<EditorSaveSettings> | null = null;

/** Muat sekali dari server; kegagalan dibiarkan memakai default (off). */
export function loadEditorSaveSettings(): Promise<EditorSaveSettings> {
  loading ??= api.getEditorSettings().then((res) => {
    publish({ formatOnSave: res.formatOnSave === true });
    return snapshot;
  }).catch(() => {
    // Coba lagi pada pemanggilan berikutnya.
    loading = null;
    return snapshot;
  });
  return loading;
}

/** Tulis ke server (optimistis; dikembalikan bila request gagal). */
export async function setEditorFormatOnSave(formatOnSave: boolean): Promise<void> {
  const previous = snapshot.formatOnSave;
  publish({ formatOnSave });
  try {
    const res = await api.saveEditorSettings({ formatOnSave });
    publish({ formatOnSave: res.formatOnSave === true });
  } catch (error) {
    publish({ formatOnSave: previous });
    throw error;
  }
}

export function useEditorSaveSettings(): EditorSaveSettings {
  return useSyncExternalStore(
    subscribeEditorSaveSettings,
    readEditorSaveSettings,
    readEditorSaveSettings,
  );
}

/** Dipakai test: kembalikan cache ke default tanpa memanggil server. */
export function resetEditorSaveSettings(): void {
  loading = null;
  publish({ formatOnSave: DEFAULT_EDITOR_SAVE_SETTINGS.formatOnSave });
}
