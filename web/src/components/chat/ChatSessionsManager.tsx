/**
 * @deprecated Nama lama untuk `ChatSessionsMenu`.
 *
 * Dialog **Kelola sesi chat** (`ChatSessionsManager`) sudah diganti panel menu
 * (`web/src/components/chat/ChatSessionsMenu.tsx`) yang dipasang di title bar —
 * lihat `docs/features/chat-sessions.md`. Berkas ini tinggal alias tipis supaya
 * impor lama tidak putus; jangan menambah logika di sini.
 */
export {
  ChatSessionsMenu as ChatSessionsManager,
  type ChatSessionsMenuProps as ChatSessionsManagerProps,
} from "@/components/chat/ChatSessionsMenu";
