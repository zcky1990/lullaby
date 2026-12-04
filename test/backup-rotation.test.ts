import { equal, ok } from "node:assert/strict";
import { join } from "node:path";

const rotation = await import("../src/server/backup-rotation.ts");

const dir = await Deno.makeTempDir();

Deno.test("backup-rotation: keep dibatasi 1..100 dengan default 7", () => {
  equal(rotation.clampBackupKeep(undefined), rotation.DEFAULT_BACKUP_KEEP);
  equal(rotation.clampBackupKeep("abc"), rotation.DEFAULT_BACKUP_KEEP);
  equal(rotation.clampBackupKeep(0), rotation.MIN_BACKUP_KEEP);
  equal(rotation.clampBackupKeep(-5), rotation.MIN_BACKUP_KEEP);
  equal(rotation.clampBackupKeep(5000), rotation.MAX_BACKUP_KEEP);
  equal(rotation.clampBackupKeep("3"), 3);
  equal(rotation.clampBackupKeep(2.9), 2);
});

Deno.test("backup-rotation: folder belum ada dianggap kosong", async () => {
  const files = await rotation.listBackupFiles(join(dir, "belum-ada"));
  equal(files.length, 0);
});

Deno.test("backup-rotation: simpan file membuat folder dan mengembalikan ukuran", async () => {
  const target = join(dir, "backups");
  const saved = await rotation.saveBackupFile(
    target,
    "lullaby-global-backup-2025-01-01T00-00-00-000Z.json",
    '{"a":1}',
  );
  equal(saved.bytes, 7);
  ok(saved.path.endsWith("lullaby-global-backup-2025-01-01T00-00-00-000Z.json"));
  const info = await Deno.stat(saved.path);
  equal(info.size, 7);
});

Deno.test("backup-rotation: hanya file .json yang dianggap backup", async () => {
  const target = join(dir, "mixed");
  await Deno.mkdir(target, { recursive: true });
  await Deno.writeTextFile(join(target, "catatan.txt"), "abaikan");
  await Deno.writeTextFile(join(target, "README.md"), "abaikan");
  await Deno.writeTextFile(join(target, "lullaby-global-backup-a.json"), "{}");

  const files = await rotation.listBackupFiles(target);
  equal(files.length, 1);
  equal(files[0].name, "lullaby-global-backup-a.json");
  equal(files[0].bytes, 2);
});

Deno.test("backup-rotation: prune menyisakan N terbaru", async () => {
  const target = join(dir, "rotate");
  const names = [
    "lullaby-global-backup-2025-01-01T00-00-00-000Z.json",
    "lullaby-global-backup-2025-01-02T00-00-00-000Z.json",
    "lullaby-global-backup-2025-01-03T00-00-00-000Z.json",
    "lullaby-global-backup-2025-01-04T00-00-00-000Z.json",
    "lullaby-global-backup-2025-01-05T00-00-00-000Z.json",
  ];
  for (const name of names) {
    await rotation.saveBackupFile(target, name, `{"name":"${name}"}`);
  }

  const before = await rotation.listBackupFiles(target);
  equal(before.length, 5);

  const removed = await rotation.pruneBackupFiles(target, 2);
  equal(removed.length, 3);

  const after = await rotation.listBackupFiles(target);
  equal(after.length, 2);
  const remaining = after.map((file) => file.name).sort();
  equal(remaining[0], names[3]);
  equal(remaining[1], names[4]);
});

Deno.test("backup-rotation: prune dengan keep lebih besar tidak menghapus apa pun", async () => {
  const target = join(dir, "keep-all");
  await rotation.saveBackupFile(target, "lullaby-global-backup-a.json", "{}");
  const removed = await rotation.pruneBackupFiles(target, 10);
  equal(removed.length, 0);
  equal((await rotation.listBackupFiles(target)).length, 1);
});

Deno.test({
  name: "backup-rotation: bersihkan folder temp",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    await Deno.remove(dir, { recursive: true });
  },
});
