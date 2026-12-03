/**
 * Plan mode → aksi "lihat plan", "build", dan "simpan plan ke docs/plan".
 *
 * Plan mode (`chat.composer.modeAria`) hanya menghasilkan teks rencana: agent
 * dilarang menulis file (`DEFAULT_PLAN_PROMPT` di `src/server/prompts.ts`).
 * Setelah plan selesai, pengguna biasanya ingin tiga hal (pola Cursor):
 *
 * 1. **lihat plan** — baca rencana penuh tanpa scroll balik di transkrip,
 * 2. **build** — lanjutkan ke mode build dengan plan yang sama sebagai konteks,
 * 3. **simpan** — arsipkan plan sebagai Markdown di workspace,
 *    **di dalam folder `docs/plan/`** (bukan di akar `docs/` supaya dokumen
 *    fitur di `docs/` tetap rapi).
 *
 * Semua fungsi di sini murni (tanpa React/fetch) supaya mudah diuji; komponen
 * `web/src/components/chat/PlanActions.tsx` yang melakukan IO.
 */

/** Folder arsip plan di dalam workspace project. */
export const PLAN_DOCS_DIR = "docs/plan";

/** Batas panjang judul plan (dipakai untuk nama file + judul dialog). */
const MAX_TITLE = 80;

/**
 * Tebak apakah sebuah jawaban assistant adalah hasil Plan mode.
 *
 * Dipakai saat memuat riwayat sesi: `chat_messages` tidak menyimpan mode per
 * pesan, jadi plan lama dikenali dari bentuknya. Sengaja konservatif — jawaban
 * biasa (paragraf penjelasan) tidak boleh ikut kena, karena tombol plan hanya
 * berguna pada jawaban yang memang berisi rencana.
 */
export function isPlanLike(content: string): boolean {
  const text = content.trim();
  if (text.length < 60) return false;
  // Heading yang menyebut plan/rencana/implementasi.
  if (/^#{1,6}\s+.*\b(plan|rencana|implementation|implementasi|roadmap)\b/im.test(text)) {
    return true;
  }
  // Baris pertama diawali "Plan …" / "Rencana …" (plan tanpa heading).
  if (/^(plan|rencana)\b/im.test(text)) return true;
  // Format ringkas ala plan prompt: "Goal:" / "Tujuan:".
  return /^(goal|tujuan|objective)\s*[:：]/im.test(text);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clipTitle(text: string): string {
  const one = oneLine(text);
  if (one.length <= MAX_TITLE) return one;
  const cut = one.slice(0, MAX_TITLE);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trim()}…`;
}

/**
 * Judul plan: heading pertama (`# …`), kalau tidak ada pakai baris teks pertama
 * yang bukan blok kode/tabel.
 */
export function planTitle(content: string): string {
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line.trim());
    if (heading) return clipTitle(heading[1].replace(/\*\*/g, ""));
  }
  for (const line of lines) {
    const plain = line.trim().replace(/^[-*+]\s+/, "").replace(/[*_`]/g, "");
    if (plain && !plain.startsWith("|") && !plain.startsWith("```")) return clipTitle(plain);
  }
  return "Plan";
}

/** Slug aman untuk nama file (`Rencana: Cache LLM!` → `rencana-cache-llm`). */
export function planSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "plan";
}

/** Cap waktu lokal `YYYYMMDD-HHmm` supaya urutan file mengikuti waktu simpan. */
export function planStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("")
  }-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function planFileName(title: string, date: Date): string {
  return `${planStamp(date)}-${planSlug(title)}.md`;
}

/** Path relatif workspace tujuan simpan: `docs/plan/<stamp>-<slug>.md`. */
export function planDocPath(title: string, date: Date): string {
  return `${PLAN_DOCS_DIR}/${planFileName(title, date)}`;
}

function comparablePath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase();
}

/**
 * Hindari menimpa arsip plan lain: `…-plan.md` → `…-plan-2.md` → `…-plan-3.md`.
 *
 * `existing` = indeks file workspace (`GET /files/index`), boleh kosong kalau
 * indeks gagal dibaca; server tetap menolak path di luar workspace.
 */
export function uniquePlanPath(path: string, existing: Iterable<string>): string {
  const taken = new Set<string>();
  for (const item of existing) taken.add(comparablePath(item));
  if (!taken.has(comparablePath(path))) return path;
  const stem = path.replace(/\.md$/i, "");
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${stem}-${index}.md`;
    if (!taken.has(comparablePath(candidate))) return candidate;
  }
  return `${stem}-${Date.now()}.md`;
}

/** true bila path berada di folder arsip plan. */
export function isPlanDocPath(path: string): boolean {
  const normalized = comparablePath(path);
  return normalized.startsWith(`${PLAN_DOCS_DIR}/`) && normalized.endsWith(".md");
}

/** Buang heading pertama bila isinya sama dengan judul (agar tidak dobel). */
function stripLeadingTitle(content: string, title: string): string {
  const lines = content.split(/\r?\n/);
  let index = 0;
  while (index < lines.length && !lines[index].trim()) index += 1;
  const first = lines[index]?.trim() ?? "";
  const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(first);
  if (heading && clipTitle(heading[1].replace(/\*\*/g, "")) === title) {
    return lines.slice(index + 1).join("\n").replace(/^\n+/, "");
  }
  return content;
}

export interface PlanDocOptions {
  title?: string;
  date?: Date;
  project?: string;
}

/**
 * Markdown arsip plan: judul + blok meta kecil lalu isi plan apa adanya.
 *
 * Isi plan tidak diubah (list/heading/tabel tetap utuh) supaya arsip bisa
 * dibaca ulang sebagai dokumen biasa di tab editor.
 */
export function buildPlanMarkdown(content: string, options: PlanDocOptions = {}): string {
  const body = content.trim();
  const title = clipTitle(options.title ?? planTitle(body)) || "Plan";
  const date = options.date ?? new Date();
  const stamp = `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const meta = [`> Plan dari chat · ${stamp}`];
  if (options.project?.trim()) meta.push(`> Project: ${options.project.trim()}`);
  return [`# ${title}`, "", ...meta, "", stripLeadingTitle(body, title), ""].join("\n");
}

/**
 * Pesan yang dikirim ke mode build saat pengguna menekan **Build**.
 *
 * Plan lengkap ikut sebagai lampiran teks (bukan ditempel ke pesan) supaya
 * transkrip tetap ringkas — pola yang sama dengan paste seleksi editor.
 */
export function buildPlanImplementPrompt(title: string): string {
  const name = oneLine(title) || "Plan";
  return [
    `Implementasikan plan "${name}" pada lampiran (mode build).`,
    "",
    "Ikuti urutan langkahnya, jaga perubahan tetap minimal, jalankan test yang relevan, lalu ringkas hasilnya.",
  ].join("\n");
}

/** Nama chip lampiran plan di transkrip (`plan/<stamp>-<slug>.md`). */
export function planAttachmentName(title: string, date: Date): string {
  return `plan/${planFileName(title, date)}`;
}
