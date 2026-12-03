import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import type { AddToChatDialogProps } from "@/components/chat/AddToChatDialog";
import { dispatchAddToChat } from "@/lib/add-to-chat-events";
import { clipContext } from "@/lib/chat-context";
import { requestChatOpen } from "@/lib/chat-drag";
import { planAutoAddToChat } from "@/lib/editor-snippet";

/**
 * Lazy boundary (PERF-9) sekaligus **pintu masuk shortcut `Cmd/Ctrl+L`**.
 *
 * Dua jalur:
 *
 * | Jalur | Perilaku |
 * | --- | --- |
 * | Seleksi dari tab editor (`path` + rentang baris) | **Tanpa dialog**. Seleksi langsung dilampirkan ke chat dan composer hanya menerima token `path/file.ts:1-10` (lihat `lib/editor-snippet.ts`). Chunk dialog bahkan tidak diunduh. |
 * | Seleksi lain (preview markdown, seleksi DOM) | Dialog tetap tampil supaya pengguna bisa menulis prompt sebelum menambahkan. |
 *
 * Handler `Cmd/Ctrl+L` ada di `App.tsx` (70 KB, hanya bisa ditulis lewat script
 * ber-anchor), jadi keputusan "langsung vs dialog" ditaruh di seam ini: App
 * selalu mengirim seleksi aktif sebagai props, di sini seleksi itu diringkas.
 *
 * Implementasi dialog (±3 KB) tetap dipisah ke
 * `components/chat/AddToChatDialog.tsx` supaya tidak ikut chunk utama.
 */
export type { AddToChatDialogProps };

const AddToChatDialogImpl = lazy(() =>
  import("@/components/chat/AddToChatDialog").then((module) => ({
    default: module.AddToChatDialog,
  }))
);

export function AddToChatDialog(props: AddToChatDialogProps) {
  const { open, selection, sourceLabel, onOpenChange } = props;
  /** `null` = seleksi tidak bisa diringkas → dialog normal. */
  const plan = useMemo(
    () => (open ? planAutoAddToChat(selection) : null),
    [open, selection],
  );
  /** Sidik aksi terakhir: React StrictMode menjalankan effect dua kali saat mount. */
  const lastKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      lastKeyRef.current = null;
      return;
    }
    if (!plan) return;
    const key = `${plan.token}\u0000${selection}`;
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;

    requestChatOpen();
    dispatchAddToChat({
      // Isi kode tetap sampai ke model sebagai lampiran teks (chip di bawah
      // composer), jadi tidak ada konteks yang hilang walau transkrip ringkas.
      selection: clipContext(plan.snippet.text),
      // `prompt` = teks yang ditempel ke composer chat. Lewat jalur itulah token
      // ringkas masuk ke kotak pesan tanpa membuka dialog.
      prompt: plan.token,
      // Dipakai `ChatSidebar` sebagai nama chip lampiran (`Seleksi: <label>`),
      // sehingga path + rentang baris tetap terlihat di transkrip.
      sourceLabel: plan.token,
    });
    onOpenChange(false);
  }, [open, plan, selection, onOpenChange]);

  // Seperti wrapper dialog lain: belum di-mount selama `open === false`, jadi
  // chunk implementasi tidak diunduh (fallback `null`, bukan skeleton).
  if (!props.open) return null;

  // Auto-add `Cmd/Ctrl+L`: jangan render dialog sama sekali (tanpa kedipan).
  if (plan) return null;

  return (
    <Suspense fallback={null}>
      <AddToChatDialogImpl
        open={open}
        selection={selection}
        sourceLabel={sourceLabel}
        onOpenChange={onOpenChange}
      />
    </Suspense>
  );
}
