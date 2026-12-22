# Sesi Cursor & Antigravity

Lullaby bisa membaca sesi agent yang tersimpan di disk oleh **Cursor** dan **Antigravity**, lalu
menampilkannya dengan cakupan yang sama seperti Orca: **Workspace**, **Project**, dan **All**.

Sesi Lullaby dan sesi agent Cursor/Antigravity dikelola dari tab **Sesi**
di sidebar kanan ([chat-sessions.md](chat-sessions.md)).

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

Tab **Sesi** di sidebar kanan (`ChatSessionsMenu`) punya dua tampilan
**Chat** dan **Agent** (satu grup tombol). Tombol **Chat** di title bar membuka/menutup
sidebar:

1. Di **Agent**, cari judul, cuplikan, atau path (`InputGroup`).
2. Cakupan Workspace / Project / All dan **Muat ulang** ada di bagian collapsible
   (`<details>`), tetap terbuka secara default.
3. Daftar dikelompokkan per workspace dalam `<details>` yang bisa dilipat; setiap sesi
   adalah `Item` yang bisa diklik.
   Ikon Cursor / Antigravity (`CliAgentIcon`) memakai aset hitam di tema terang dan
   putih di tema gelap.
4. Klik sesi untuk mengimpor transkrip ke `chat_sessions` di project yang cocok, menautkan
   `cli_session_id`, lalu membuka sidebar chat.

Bila provider `cursor-cli` / `antigravity-cli` belum ada, transkrip tetap masuk ke chat; giliran
berikutnya memakai resume native setelah provider CLI ditambahkan di Global Settings → LLM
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
- `web/src/lib/cli-sessions.test.ts` — filter/group UI + wiring menu title bar
