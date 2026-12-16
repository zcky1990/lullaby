/**
 * Housekeeping roadmap: ganti §10 `docs/improvements.md` dengan ringkasan
 * roadmap fitur produk. Dokumen lengkapnya: `docs/plan/roadmap-fitur-produk.md`.
 *
 * Jalankan: `deno run -A scripts/apply-roadmap-doc.ts`
 *
 * Idempotent — aman dijalankan berulang. Skrip ini sengaja tidak menulis ulang
 * seluruh dokumen (31 KB) dan tidak mengubah §1–§9, supaya isi backlog lama
 * tidak hilang.
 */

const PATH = "docs/improvements.md";
const COMPLETED = ["PERF-1", "PERF-2", "PERF-5", "PERF-6", "REL-1", "CI-1", "DX-1"];

const SECTION = `## 10. Roadmap fitur produk (Gelombang 1–3)

Roadmap lengkap + status per tiket: [\`plan/roadmap-fitur-produk.md\`](plan/roadmap-fitur-produk.md).
EPIC **PROD-00** (\`LOCAL-337D94\`), sub-tiket \`PROD-1\` … \`PROD-9\`.

| Gelombang | Isi | Status |
| --- | --- | --- |
| 1 | Timeline aktivitas (\`GET /api/reports/timeline\`), sleep report harian (\`GET /api/reports/daily\`), rotasi backup (\`POST /api/backup/global/rotate\`) | **Selesai** — backup terjadwal/cron masih \`PROD-3\` |
| 2 | Alur PR (\`createPullRequest\` di \`github.ts\` + tombol di GitTab/Review), automation penuh setelah Build/Review | Backlog — \`PROD-4\`, \`PROD-5\` |
| 3 | Provider Linear, template project, PRD→epic + dependency graph, release checklist agent | Backlog — \`PROD-6\` … \`PROD-9\` |

Housekeeping yang menyertai roadmap: **PERF-1, PERF-2, PERF-5, PERF-6, REL-1, CI-1, DX-1** sudah
selesai — tandai di tabelnya bila belum. Baseline ukuran aset diperbarui mengikuti pengukuran
terakhir (\`web/dist/assets\` ± 7 MB; ukur ulang sebelum mengubah angka).
`;

const text = await Deno.readTextFile(PATH);
const lines = text.split("\n");
const start = lines.findIndex((line) => /^##\s*10(?:\.|\s|$)/.test(line));
if (start === -1) {
  console.error(
    `[roadmap-doc] Heading "## 10" tidak ditemukan di ${PATH} — tidak ada yang diubah.`,
  );
  Deno.exit(1);
}

const head = lines.slice(0, start).join("\n").trimEnd();
const next = `${head}\n\n${SECTION}`.trimEnd() + "\n";

if (next === text) {
  console.log("[roadmap-doc] Sudah sesuai, tidak ada perubahan.");
} else {
  await Deno.writeTextFile(PATH, next);
  const replaced = lines.length - start;
  console.log(
    `[roadmap-doc] §10 diganti: ${replaced} baris lama → ${
      SECTION.trimEnd().split("\n").length
    } baris baru.`,
  );
}

const found = COMPLETED.filter((id) => head.includes(id));
const missing = COMPLETED.filter((id) => !head.includes(id));
console.log(`[roadmap-doc] id selesai ditemukan: ${found.join(", ") || "(tidak ada)"}`);
if (missing.length > 0) {
  console.log(`[roadmap-doc] belum ada di dokumen: ${missing.join(", ")} — tandai manual.`);
}
