/**
 * @deprecated Nama lama untuk `ChatSessionsMenu`.
 *
 * Dialog **Kelola sesi chat** sudah diganti panel tab Sesi di sidebar kanan
 * (`web/src/components/chat/ChatSessionsMenu.tsx`). Berkas ini tinggal alias
 * tipis supaya impor lama tidak putus; jangan menambah logika di sini.
 */
export {
  ChatSessionsMenu as ChatSessionsManager,
  type ChatSessionsMenuProps as ChatSessionsManagerProps,
} from "@/components/chat/ChatSessionsMenu";
