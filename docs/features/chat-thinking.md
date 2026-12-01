# Proses berpikir chat (collapsible)

Chat agent memancarkan langkah (`chat.step`) dengan lima `kind`:
`thinking` | `tool` | `approval` | `permission` | `assistant`
(`src/server/chat/types.ts`, emitter di `src/server/chat/steps.ts`).

Sebelumnya semua langkah dirender rata di satu kotak. Langkah `thinking` berisi teks delta
model yang terus bertambah (lihat `createCursorProgress` di `agent.ts`, yang mengirim
`detail` bergeser ±240 karakter setiap ≥200 ms), jadi kotak itu memanjang dan mendorong
langkah tool/approval keluar dari layar saat streaming.

## Perilaku sekarang

Langkah dipisah menjadi dua blok di `ChatStepsPanel`
(`web/src/components/chat/ChatMessageList.tsx`):

| Blok                        | Komponen                                | Visibilitas                                     |
| --------------------------- | --------------------------------------- | ----------------------------------------------- |
| **Proses berpikir**         | `web/src/components/chat/ChatThinkingPanel.tsx` | Collapsible: terbuka saat berpikir, menutup sendiri saat selesai |
| **Aksi** (tool/approval/permission/assistant) | `ChatStepsPanel` (inline) | Selalu terlihat                                  |

- Header panel berpikir: ikon status (spinner/✓/⚠), label
  (`chat.thinking.running` / `chat.thinking.error` / `chat.thinking.title`), jumlah langkah
  (`{count} steps`), durasi (`formatDuration`), dan **judul langkah terakhir** sebagai ringkasan
  saat panel tertutup.
- Isi panel: satu baris per langkah (`title` + `detail`), dibatasi `max-h-64` dengan scroll
  sendiri (`overflow-y-auto`, `scrollbar-width: thin`).
- Toggle memakai pola disclosure (`aria-expanded` + `aria-controls`, chevron berputar), jadi
  bisa dioperasikan dengan keyboard dan terbaca screen reader.
- Saat belum ada langkah sama sekali dan pesan sedang dikirim, panel menampilkan baris
  `chat.steps.working` (spinner) seperti sebelumnya.

## Aturan buka/tutup

Helper murni di `web/src/lib/chat-thinking.ts` (dites di `web/src/lib/chat-thinking.test.ts`):

| Fungsi                      | Peran                                                                 |
| --------------------------- | --------------------------------------------------------------------- |
| `splitSteps(steps)`         | Memisahkan `thinking` dan `actions` tanpa mengubah urutan             |
| `summarizeThinking(steps)`  | `count`, `running`, `error` (hanya bila tidak ada yang berjalan), `durationMs` (`ts` terakhir − pertama), `lastTitle` |
| `defaultThinkingOpen(...)`  | `running` → buka, selesai → tutup                                     |
| `thinkingRunSignature(...)` | Id run dari `ts` langkah pertama                                              |
| `formatDuration(ms)`        | `0s` / `<1s` / `12s` / `1m 05s`                                       |

Toggle manual pengguna diikat ke `thinkingRunSignature`, jadi:

- memilih membuka/menutup tidak ter-reset setiap ada langkah baru di run yang sama;
- run berikutnya kembali ke perilaku default (buka selama berpikir).

Implementasi tidak memakai efek samping (`useEffect`) untuk mengubah state, sehingga tidak
melanggar aturan `react-hooks/set-state-in-effect`: nilai default dihitung saat render.

## Catatan performa

`ChatThinkingPanel` dan `ChatStepsPanel` sama-sama `memo`. Panel hanya menerima `steps`
(hasil buffer per frame di `ChatSidebar`, PERF-2), jadi render ulang composer tidak
menyentuh panel ini, dan panel tidak me-render ulang transkrip.

Guard: `web/src/lib/thinking-collapsible.test.ts` memastikan pemisahan langkah, atribut
disclosure, batas tinggi, dan `memo` tidak hilang saat refactor.

## Mencolokkan provider

Bila ingin langkah berpikir lebih detail, tambahkan `detail` pada `emitChatStep(...)` dengan
`kind: "thinking"` di provider terkait (mis. `cursor.ts`); UI tidak perlu diubah — teks baru
otomatis muncul di dalam panel collapsible.
