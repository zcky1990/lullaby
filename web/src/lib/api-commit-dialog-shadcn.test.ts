import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard "implement shadcn UI" untuk dialog commit Menu API.
 *
 * Dialog commit dulu dirakit dari markup mentah ( `<textarea>`, `div` banner
 * error, `<div className="border-t">`, kelas warna `text-emerald-600
 * dark:text-emerald-400`). Sekarang wajib memakai komponen registry:
 *
 * 1. Import dari `@/components/ui/*` untuk setiap kebutuhan (bukan class ad-hoc).
 * 2. Tidak ada lagi `<textarea>` mentah maupun override `dark:*` / palet Tailwind
 *    mentah — status file memakai varian `Badge` (`gitFileBadgeVariant`).
 * 3. Primitif baru (`textarea`, `alert`, `field`) tetap mengikuti bentuk registry:
 *    `data-slot`, `cn()` dari `@/lib/utils`, dan varian semantik.
 *
 * Path dicari dari cwd (`web/` atau root repo) seperti guard lain.
 */
const CANDIDATES = [join(process.cwd(), "src"), join(process.cwd(), "web", "src")];
const SRC = CANDIDATES.find((dir) => existsSync(join(dir, "App.tsx"))) ?? CANDIDATES[0];
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const dialog = read("components/api/ApiCommitDialog.tsx");

describe("dialog commit: komponen shadcn (bukan markup mentah)", () => {
  it("mengimpor primitif registry untuk setiap bagian dialog", () => {
    const primitives = [
      "alert",
      "badge",
      "button",
      "card",
      "dialog",
      "empty",
      "field",
      "separator",
      "skeleton",
      "spinner",
      "textarea",
    ];
    for (const name of primitives) {
      expect(dialog, `ApiCommitDialog: @/components/ui/${name}`).toContain(
        `@/components/ui/${name}"`,
      );
    }
  });

  it("tidak lagi memakai elemen form/kontrol mentah", () => {
    expect(dialog).not.toContain("<textarea");
    expect(dialog).not.toContain("<input");
    expect(dialog).not.toContain("<hr");
  });

  it("tidak memakai warna hardcoded atau override dark: manual", () => {
    expect(dialog).not.toContain("dark:");
    expect(dialog).not.toContain("text-emerald");
    expect(dialog).not.toContain("text-amber");
    expect(dialog).not.toContain("text-sky");
    // Status file = varian Badge dari token tema.
    expect(dialog).toContain("gitFileBadgeVariant(");
    expect(dialog).toMatch(/<Badge\s+variant=\{gitFileBadgeVariant\(/);
  });

  it("memakai struktur dialog baku: header/footer + separator", () => {
    expect(dialog).toContain("<DialogHeader");
    expect(dialog).toContain("<DialogFooter");
    expect(dialog).toContain("<Separator />");
    expect(dialog).toContain("<DialogTitle");
    expect(dialog).toContain("<DialogDescription");
  });

  it("form pesan commit memakai Field + Textarea + hint", () => {
    expect(dialog).toContain("<Field ");
    expect(dialog).toContain("<FieldLabel");
    expect(dialog).toContain("<FieldDescription");
    expect(dialog).toContain("<Textarea");
    // Textarea tetap memegang ref untuk auto-focus + select pesan awal.
    expect(dialog).toContain("ref={messageRef}");
  });

  it("error dan hasil commit memakai Alert, bukan div berwarna", () => {
    expect(dialog).toContain('<Alert variant="destructive"');
    expect(dialog).toContain('<Alert variant="success"');
    expect(dialog).toContain("<AlertTitle>");
    expect(dialog).toContain("<AlertDescription");
  });

  it("state kosong dan loading memakai Empty/Skeleton/Spinner", () => {
    expect(dialog).toContain("<Empty ");
    expect(dialog).toContain("<EmptyDescription");
    expect(dialog).toContain("<Skeleton");
    expect(dialog).toContain("<Spinner");
  });
});

describe("primitif registry baru", () => {
  const textarea = read("components/ui/textarea.tsx");
  const alert = read("components/ui/alert.tsx");
  const field = read("components/ui/field.tsx");

  it("textarea mengikuti bentuk registry shadcn", () => {
    expect(textarea).toContain('data-slot="textarea"');
    expect(textarea).toContain('from "@/lib/utils"');
    expect(textarea).toContain("React.ComponentProps<\"textarea\">");
    // WebView macOS: autocapitalize/autocorrect harus mati untuk isi teknis.
    expect(textarea).toContain('autoCapitalize="off"');
    expect(textarea).toContain("spellCheck={false}");
  });

  it("alert punya varian semantik termasuk success dari token tema", () => {
    expect(alert).toContain("alertVariants");
    expect(alert).toContain('role="alert"');
    expect(alert).toContain("destructive:");
    expect(alert).toContain("success:");
    expect(alert).toContain("bg-success/10");
    expect(alert).not.toContain("dark:");
  });

  it("field menyediakan label, deskripsi, dan error", () => {
    for (const name of ["Field", "FieldLabel", "FieldDescription", "FieldError", "FieldGroup"]) {
      expect(field, `field.tsx: ${name}`).toContain(`export {`);
      expect(field).toContain(name);
    }
    expect(field).toContain('data-slot="field"');
  });
});

describe("helper varian status file", () => {
  const helper = read("lib/api-git-files.ts");

  it("varian Badge memakai token tema, bukan kelas palet", () => {
    expect(helper).toContain("gitFileBadgeVariant");
    expect(helper).toContain('return "success"');
    expect(helper).toContain('return "destructive"');
    expect(helper).toContain('return "outline"');
    // `gitFileTone` hanya tersisa sebagai jalur teks biasa (deprecated).
    expect(helper).toContain("@deprecated");
  });
});
