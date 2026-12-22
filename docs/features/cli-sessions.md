# Sesi Cursor & Antigravity

Lullaby bisa membaca sesi agent yang tersimpan di disk oleh **Cursor** dan **Antigravity**, lalu
menampilkannya dengan cakupan yang sama seperti Orca: **Workspace**, **Project**, dan **All**.

Sesi Lullaby sendiri (chat di sidebar) tetap dikelola lewat [chat-sessions.md](chat-sessions.md).
Menu ini khusus transkrip CLI/IDE di luar database aplikasi.

## Sumber di disk

| Agent       | Lokasi                                                                     | Resume native                        |
| ----------- | -------------------------------------------------------------------------- | ------------------------------------ |
| Cursor CLI  | `~/.cursor/chats/<md5(cwd)>/<sessionId>/` (`meta.json` + `store.db`)       | `cursor-agent --resume <sessionId>`  |
| Cursor IDE  | `~/.cursor/projects/<slug>/agent-transcripts/<id>/<id>.jsonl`              | dicoba lewat `--resume` bila CLI ada |
| Antigravity | `~/.gemini/antigravity-cli/conversation_summaries.db` (+ `conversations/`) | `agy --conversation <id>`            |

Folder home bisa dioverride untuk tes: `RND_CURSOR_CHATS_DIR`, `RND_CURSOR_PROJECTS_DIR`,
`RND_ANTIGRAVITY_CLI_DIR`, `RND_ANTIGRAVITY_DIR`.

Subagent Cursor (`isSubagent: true`) dan percakapan Antigravity bersarang (`parent_conversation_id`
/ `nesting_depth > 0`) tidak ditampilkan.

## Cakupan

- **Workspace** — `cwd` sesi sama dengan `projects.workspace_path` project aktif, atau berada di
  dalam folder itu.
- **Project** — workspace project aktif plus git worktree repo tersebut, serta sesi yang sudah
  ditautkan ke chat project (`chat_sessions.cli_session_id`).
- **All** — semua sesi yang ditemukan di mesin, dikelompokkan per workspace.

Tanpa project aktif, cakupan Workspace/Project kosong; UI jatuh ke **All**.

## UI

Menu activity bar **Sesi** membuka panel kiri (`SessionsPanel`) dan tab singleton (`SessionsTab`):

1. Pilih cakupan Workspace / Project / All.
2. Cari judul, cuplikan, atau path.
3. Daftar dikelompokkan per workspace.
4. Klik sesi untuk melihat transkrip.
5. **Lanjutkan di chat** membuat atau memakai ulang `chat_sessions` di project yang cocok, mengimpor
   transkrip sekali, menautkan `cli_session_id`, lalu membuka sidebar chat.

Bila provider `cursor-cli` / `antigravity-cli` belum ada, transkrip tetap bisa dibuka; giliran
berikutnya tidak memakai resume native sampai provider CLI ditambahkan di Global Settings → LLM
Providers.

## API

| Method | Path                                     | Keterangan                                                             |
| ------ | ---------------------------------------- | ---------------------------------------------------------------------- |
| `GET`  | `/api/cli-sessions?scope=&projectId=&q=` | Daftar sesi ter-scan                                                   |
| `GET`  | `/api/cli-sessions/:agent/:id`           | Detail + transkrip (`cursor` \| `antigravity`)                         |
| `POST` | `/api/cli-sessions/resume`               | `{ agent, id, projectId? }` → `{ projectId, sessionId, nativeResume }` |

Auth sama seperti API lokal lain (cookie sesi / `x-app-token`). Path sesi dibatasi ke root store
yang dikenal; id sesi hanya `[A-Za-z0-9._-]`.

## Test

- `test/cli-sessions.test.ts` — scan fixture, scope, resume + tautan CLI
- `web/src/lib/cli-sessions.test.ts` — filter/group UI + wiring menu
