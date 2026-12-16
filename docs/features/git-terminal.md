# Git & Terminal

## Git

Menjalankan CLI `git` di dalam `projects.workspace_path` (`src/integrations/git.ts`).

UI (SourceTree-like):

- Aside: `GitPanel` — Workspace (branch aktif, ahead/behind) + Branches lokal + Remotes
  (grouped, checkout → local tracking) + Stashes (apply)
- Tab: `GitTab` dua kolom dengan splitter (lebar tersimpan di `localStorage`)
  - Toolbar: Fetch / Pull / Push / Branch / Merge / Stash
  - **File Status**: kiri = Staged / Unstaged / Untracked + form commit; kanan = diff
  - **History**: kiri = daftar commit; kanan = meta + `git show` patch

Route: `/api/projects/:id/git/*` (`status`, `branches`, `log`, `diff`, `show`, `stage`,
`unstage`, `commit`, `checkout`, `clone`, `fetch`, `pull`, `push`, `branch`, `merge`, `stash`).
Path di-guard (`--` / reject escape). Jika folder bukan repo git, API mengembalikan error
yang jelas.

### Klik kanan + partial staging (SourceTree-like)

Dua route tambahan dimount dari `main.ts` (`src/server/routes/git-actions.ts`) — bukan dari
`router.ts`, jadi guard `handleCoreRequest` tidak berubah:

| Method | Path | Fungsi |
|---|---|---|
| POST | `/api/projects/:id/git/discard` | `{ paths }` → tracked: `git restore --source=HEAD --staged --worktree`, untracked: hapus file dari disk. Balasan `{ ok, count }` |
| POST | `/api/projects/:id/git/apply-patch` | `{ path, patch, cached?, reverse? }` → `git apply` patch unified diff satu file (`--cached` = index, `--reverse` = buang hunk) |

`src/server/git-patch.ts` (pure, diuji `test/git-patch.test.ts`) mem-parse header patch dan
menolak patch yang menyentuh file lain, rename, atau path escape — jadi endpoint `apply-patch`
tidak bisa dipakai menulis file di luar `path` yang diminta.

UI (`web/src/components/git/`):

- `GitFileSection.tsx` — klik kanan file: **Stage/Unstage file** dan **Reset perubahan…**
  (untracked → **Hapus file…**). Konfirmasi memakai `confirm()` sebelum reset/hapus.
- `GitDiffView.tsx` — tiap hunk punya tombol saat hover header hunk: **Stage hunk**
  (working tree), **Unstage hunk** (staged), **Discard hunk**. Parsing/building patch ada di
  `web/src/lib/git-hunks.ts` (diuji `web/src/lib/git-hunks.test.ts`).
- Partial staging otomatis dimatikan untuk diff file baru (`new file mode` / `--- /dev/null`),
  file terhapus, dan binary; file untracked hanya bisa di-stage/hapus seluruhnya.

**Clone** (Project Settings → Workspace): `POST …/git/clone` dengan
`{ url, protocol?: "https"|"ssh" }`. Clone masuk ke `workspace_path` yang sudah diset
(folder harus kosong). URL dinormalisasi ke HTTPS atau SSH; shorthand `org/repo`
diasumsikan GitHub. Auth memakai credential git lokal.

### Saran pesan commit (GIT-SUGGEST · LOCAL-BC9BCA)

Tombol **Saran pesan** (ikon Sparkles) di form commit tab Git meminta LLM menulis pesan commit
dari diff perubahan, lalu mengisi textarea commit message.

| Hal | Nilai |
|---|---|
| Route | `POST /api/projects/:id/git/commit-message` → `{ ok, message, staged }` |
| Modul | `src/server/routes/git-commit-message.ts` (dimount dari `main.ts`, `router.ts` tidak berubah) + `src/server/commit-message.ts` |
| Konteks | `git diff --cached`; index kosong → fallback `git diff` working tree. Daftar file dari `git status` + nama branch. Diff dipotong 8.000 karakter |
| Prompt | Conventional Commits, subject ≤ 72 karakter, body opsional 1–3 poin. Default `DEFAULT_COMMIT_MESSAGE_PROMPT`, bisa dioverride lewat `app_settings.commit_message_prompt` |
| Provider | `body.providerId` → default Global Settings (config Doc Studio) → provider pertama. Tanpa provider: `400 llm_not_configured` |
| Error lain | `400 no_changes` (tidak ada perubahan), `502 suggestion_failed` (jawaban model tidak terbaca) |
| Output | `{ ok, message, staged }`; `message` sudah dibersihkan dari pagar kode, label `Commit message:`, dan kutip pembungkus |
| Event | `git.commit_message_suggested` (`{ projectId, staged }`) |
| Test | `test/git-commit-message.test.ts` |

Tombol dinonaktifkan saat working tree bersih, saat saran sedang disusun, atau saat commit
berjalan. Error dari server muncul di baris error yang sama dengan aksi git lain.

## Terminal

### Model: sesi dimiliki server, bukan socket

`src/server/terminal-sessions.ts` menyimpan registry sesi PTY:

| Field | Arti |
|---|---|
| `id` | Id sesi (dibuat klien saat membuka tab, atau UUID server) |
| `workspace` | cwd shell (= `projects.workspace_path`), sekaligus scope kepemilikan sesi |
| `scope` | `project` (default, terikat workspace) atau `app` (terminal milik aplikasi) |
| `status` | `starting` → `ready` → `exited` / `error` |
| `buffer` | `TerminalRingBuffer` (default 400.000 karakter, offset absolut) |
| `subscribers` | Socket yang sedang menempel |
| `pendingInput` / `pendingResize` | Input/resize yang datang sebelum PTY siap |

Socket WebSocket hanya **attach/detach**. Konsekuensinya (yang dulu rusak):

- refresh UI / remount komponen / HMR **tidak** membunuh shell;
- output tidak hilang: saat attach ulang, server mengirim ulang scrollback
  (`?replay=1`, dimatikan klien pada percobaan reconnect agar isi xterm tidak dobel);
- keystroke/resize yang dikirim sebelum PTY siap **diantrekan**, bukan dibuang;
- status tidak menggantung "ready" saat socket mati: ada ping JSON tiap 20 detik dan
  socket ditutup bila tidak ada pong dalam 60 detik;
- sesi mati tanpa penonton dibersihkan otomatis (exit/error: 5 menit, idle: 2 jam),
  dan jumlah sesi dibatasi 6 per workspace / 24 total.

### Protokol WebSocket

Upgrade: `/api/projects/:id/terminal?cols=&rows=&shell=&session=&replay=`

- `shell`: `zsh` | `bash` (opsional; fallback ke default global)
- `session`: id sesi untuk attach ulang (opsional; tanpa ini dibuat sesi baru)
- `replay`: `0` = jangan kirim scrollback (dipakai saat reconnect)

Klien → server:

| Frame | Isi |
|---|---|
| biner | input mentah (UTF-8) |
| `{type:"input",data}` | input teks |
| `{type:"resize",cols,rows}` | ubah ukuran PTY |
| `{type:"pong"}` | balasan ping |

Server → klien:

| Frame | Isi |
|---|---|
| biner | output PTY |
| `{type:"ready",id,cwd,shell,status,cols,rows,attached,replayed,error?}` | sesi siap/di-attach |
| `{type:"exit",code}` | proses selesai |
| `{type:"error",message}` | gagal membuat PTY |
| `{type:"ping"}` | keepalive (balas `pong`) |

Default shell global: `GET`/`PUT` `/api/settings/terminal` → `{ shell }`
(`app_settings.terminal_shell`). PTY lewat `@sigma/pty-ffi` (butuh `--allow-ffi`).

### REST (dipakai UI dan agent)

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/projects/:id/terminals` | daftar sesi + cuplikan output (tanpa ANSI) |
| GET | `/api/projects/:id/terminals/:sessionId` | detail + output (`since`, `tailLines`, `ansi=1`) |
| DELETE | `/api/projects/:id/terminals/:sessionId` | kill sesi (PTY ikut mati) |

Ketiganya memeriksa `workspace` project: sesi milik workspace lain → `404 session_not_found`.

### Terminal milik aplikasi (tanpa project)

Sesi project butuh `projects.workspace_path`; tanpa project terpilih panel Terminal dulu hanya
menampilkan "Belum ada project". Aplikasi sekarang punya **sesi terminal sendiri**:

| Hal | Nilai |
|---|---|
| Sakelar | `app_settings.app_terminal_enabled`, `GET`/`PUT /api/settings/app-terminal` → `{ enabled, cwd }` (UI: Global Settings → Terminal) |
| Default | **mati** — semua endpoint sesi aplikasi menjawab `403 app_terminal_disabled` |
| cwd | `appTerminalCwd()` = `$HOME` (fallback `appDataDir()`) |
| Scope sesi | `TerminalSession.scope = "app"`; `listTerminalSessions(workspace)` tidak pernah memuatnya |
| WS | `/api/app-terminal?cols=&rows=&shell=&session=&replay=` (frame sama dengan sesi project) |
| REST | `GET /api/app-terminals` (daftar + `cwd`), `GET`/`DELETE /api/app-terminals/:sessionId` |
| Kill | `DELETE` hanya untuk sesi ber-scope `app`; id sesi project → `404 session_not_found` |

- Modul: `src/server/routes/app-terminal.ts` (dimount dari `main.ts`, jadi `router.ts` tidak
  berubah) + `src/server/app-terminal-settings.ts` (sakelar, tanpa impor PTY supaya bisa diuji).
- Menyetel sakelar ke `false` **menutup semua sesi aplikasi yang masih hidup** — supaya tidak
  ada PTY yatim yang tidak bisa di-kill lagi (endpoint sesi ikut 403).
- `handleTerminal(req, cwd, defaultShell, scope)` dipakai kedua jenis sesi; sesi hanya bisa
  di-reattach bila `workspace` **dan** `scope` cocok.
- Di UI, panel Terminal memakai sesi aplikasi saat **tidak ada project terpilih**:
  `TerminalPanel` mengirim `projectId` kosong dan `buildTerminalSocketUrl`
  (`web/src/lib/terminal-attach.ts`) memilih `/api/app-terminal`. Nilai sakelar dibaca ulang
  tiap panel dibuka, jadi switch di Global Settings langsung berlaku.
- Agent chat tetap hanya melihat sesi workspace project (`list_terminals` / `read_terminal` /
  `write_terminal`), jadi sesi aplikasi tidak pernah ikut terbaca agent.

### UI

`TerminalPanel` (tinggi tersimpan, picker zsh/bash +) + multi `TerminalSession` (xterm.js).
Session tetap mounted saat panel disembunyikan. Menutup tab = `DELETE` (shell mati);
menyembunyikan panel **tidak** mematikan shell. Status `reconnecting` muncul saat socket
sedang disambung ulang (backoff 300ms → 5s, maks 6 percobaan).

### Agent membaca terminal

Tiga tool chat (`src/server/chat/terminal-tools.ts`, hanya mode **Build** + butuh workspace):

| Tool | Approval | Fungsi |
|---|---|---|
| `list_terminals` | – | sesi aktif: id, shell, status, ukuran buffer, 3 baris terakhir |
| `read_terminal` | – | baca output; parameter `session?`, `tailLines` (default 40), `since`, `wait`, `ansi` |
| `write_terminal` | **ya** (per-call) | kirim input ke sesi; `submit` default true (Enter) |

Pola pemakaian agent: `write_terminal` → `read_terminal` dengan `wait: true` (menunggu output
"idle" maks 5 detik) → kirim `offset` hasilnya sebagai `since` pada pembacaan berikutnya
supaya hanya membaca output baru.

`write_terminal` sengaja **tidak** dimasukkan ke `WRITE_TOOLS` (alur diff file): ia butuh
approval per-call lewat `APPROVAL_REQUIRED_TOOLS`, dan judul step-nya tidak menampilkan isi
perintah (bisa berisi token/secret).

Batas: output yang dibaca maksimal 20.000 karakter per panggilan; bila offset yang diminta
sudah dibuang dari buffer, hasil menyertakan `truncated: true`.

## Worktree Menu API (`api/*`)

Menu API (LOCAL-A4010B) membuat **git worktree terpisah** untuk collection mode
git: `{appDataDir}/worktrees/<projectId>/<collectionSlug>`, branch
`api/<collectionSlug>`.

- Worktree **tidak** berada di dalam workspace project; panel Git & terminal
  tetap bekerja di `workspace_path` seperti biasa.
- `git worktree add/remove/prune` dijalankan lewat
  `src/integrations/git-worktree.ts` (bukan `git.ts`), sehingga status/index
  repo project tidak tersentuh.
- Branch `api/*` hanya berisi file collection (`api-collection.json`,
  `environments/*.json`, satu file per request).
- Commit/Push dari panel API hanya berlaku untuk worktree tersebut; commit dan
  push adalah dua aksi terpisah.
