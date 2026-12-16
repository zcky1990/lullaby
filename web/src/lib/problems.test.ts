import { beforeEach, describe, expect, it } from "vitest";
import {
  countProblems,
  getProblems,
  groupProblems,
  normalizeMarkers,
  problemPathFromUri,
  setProblems,
  severityFromMonaco,
  subscribeProblems,
  type MonacoMarkerLike,
  type Problem,
} from "@/lib/problems";

function marker(overrides: Partial<MonacoMarkerLike> = {}): MonacoMarkerLike {
  return {
    severity: 8,
    message: "Type 'string' is not assignable to type 'number'.",
    startLineNumber: 12,
    startColumn: 3,
    source: "typescript",
    resource: { path: "/Users/me/proj/src/a.ts", scheme: "file" },
    ...overrides,
  };
}

describe("severityFromMonaco", () => {
  it("memetakan MarkerSeverity Monaco (Hint 1, Info 2, Warning 4, Error 8)", () => {
    expect(severityFromMonaco(8)).toBe("error");
    expect(severityFromMonaco(4)).toBe("warning");
    expect(severityFromMonaco(2)).toBe("info");
    expect(severityFromMonaco(1)).toBe("hint");
  });

  it("nilai tak dikenal tidak pernah jadi error", () => {
    expect(severityFromMonaco(0)).toBe("hint");
    expect(severityFromMonaco(Number.NaN)).toBe("hint");
  });
});

describe("problemPathFromUri", () => {
  it("memotong root workspace dari URI absolut (model LSP)", () => {
    expect(
      problemPathFromUri({ path: "/Users/me/proj/src/a.ts", scheme: "file" }, "/Users/me/proj"),
    ).toBe("src/a.ts");
  });

  it("membuang slash depan dari model path relatif (Uri.parse)", () => {
    // `Uri.parse("src/a.ts")` menyimpan path "/src/a.ts".
    expect(problemPathFromUri({ path: "/src/a.ts", scheme: "file" })).toBe("src/a.ts");
  });

  it("membuang slash depan walau workspacePath belum diketahui", () => {
    expect(
      problemPathFromUri({ path: "/Users/me/proj/src/a.ts", scheme: "file" }, null),
    ).toBe("Users/me/proj/src/a.ts");
  });

  it("menormalkan path Windows", () => {
    expect(
      problemPathFromUri({ path: "/C:/proj/src/a.ts", scheme: "file" }, "C:\\proj"),
    ).toBe("src/a.ts");
  });

  it("mengembalikan string kosong untuk URI tanpa path", () => {
    expect(problemPathFromUri(null)).toBe("");
    expect(problemPathFromUri({ path: "" })).toBe("");
  });
});

describe("normalizeMarkers", () => {
  it("menghasilkan bentuk { path, severity, line, column, message, source }", () => {
    const problems = normalizeMarkers([marker()], { workspacePath: "/Users/me/proj" });
    expect(problems).toEqual([
      {
        path: "src/a.ts",
        severity: "error",
        line: 12,
        column: 3,
        message: "Type 'string' is not assignable to type 'number'.",
        source: "typescript",
      },
    ]);
  });

  it("menggabungkan marker dari model LSP (absolut) dan model TS (relatif)", () => {
    const problems = normalizeMarkers([
      marker({ resource: { path: "/src/a.ts", scheme: "file" } }),
      marker({ resource: { path: "/Users/me/proj/src/a.ts", scheme: "file" }, startLineNumber: 4 }),
    ], { workspacePath: "/Users/me/proj" });
    expect(problems.map((item) => `${item.path}:${item.line}`)).toEqual([
      "src/a.ts:4",
      "src/a.ts:12",
    ]);
  });

  it("mengurutkan error dulu, lalu warning/info/hint", () => {
    const problems = normalizeMarkers([
      marker({ severity: 2, message: "info", resource: { path: "/zb.ts", scheme: "file" } }),
      marker({ severity: 4, message: "warn", resource: { path: "/a.ts", scheme: "file" } }),
      marker({ severity: 8, message: "err", resource: { path: "/zb.ts", scheme: "file" } }),
    ]);
    expect(problems.map((item) => item.message)).toEqual(["err", "warn", "info"]);
  });

  it("membuang marker tanpa pesan, tanpa resource, dan model internal", () => {
    const problems = normalizeMarkers([
      marker({ message: "   " }),
      marker({ resource: null }),
      marker({ resource: { path: "/model/1", scheme: "inmemory" } }),
      marker({ resource: { path: "/untitled/1", scheme: "untitled" } }),
      marker({ message: "valid" }),
    ]);
    expect(problems.map((item) => item.message)).toEqual(["valid"]);
  });

  it("baris/kolom 0 dijadikan 1 dan source kosong dihilangkan", () => {
    const [problem] = normalizeMarkers([
      marker({ startLineNumber: 0, startColumn: 0, source: "  " }),
    ]);
    expect(problem.line).toBe(1);
    expect(problem.column).toBe(1);
    expect("source" in problem).toBe(false);
  });
});

describe("groupProblems", () => {
  it("mengelompokkan per file dengan urutan kemunculan pertama", () => {
    const problems: Problem[] = [
      { path: "src/a.ts", severity: "error", line: 1, column: 1, message: "a1" },
      { path: "src/b.ts", severity: "warning", line: 2, column: 1, message: "b1" },
      { path: "src/a.ts", severity: "warning", line: 9, column: 1, message: "a2" },
    ];
    const groups = groupProblems(problems);
    expect(groups.map((group) => group.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(groups[0].problems).toHaveLength(2);
    expect(groups[1].problems).toHaveLength(1);
  });

  it("daftar kosong menghasilkan tanpa grup", () => {
    expect(groupProblems([])).toEqual([]);
  });
});

describe("countProblems", () => {
  it("menghitung error dan warning untuk status bar", () => {
    const counts = countProblems([
      { path: "a.ts", severity: "error", line: 1, column: 1, message: "e" },
      { path: "a.ts", severity: "error", line: 2, column: 1, message: "e" },
      { path: "a.ts", severity: "warning", line: 3, column: 1, message: "w" },
      { path: "a.ts", severity: "info", line: 4, column: 1, message: "i" },
      { path: "a.ts", severity: "hint", line: 5, column: 1, message: "h" },
    ]);
    expect(counts).toEqual({ errors: 2, warnings: 1, total: 5 });
  });
});

describe("store daftar masalah", () => {
  beforeEach(() => {
    setProblems([]);
  });

  it("isi yang sama tidak memicu subscriber (hindari render ulang)", () => {
    const problem: Problem = {
      path: "src/a.ts",
      severity: "error",
      line: 1,
      column: 2,
      message: "boom",
      source: "typescript",
    };
    let notified = 0;
    const unsubscribe = subscribeProblems(() => {
      notified += 1;
    });
    setProblems([problem]);
    setProblems([{ ...problem }]);
    unsubscribe();
    expect(notified).toBe(1);
    expect(getProblems()).toHaveLength(1);
  });

  it("mengganti snapshot saat isi berubah", () => {
    setProblems([
      { path: "src/a.ts", severity: "warning", line: 3, column: 1, message: "w" },
      { path: "src/a.ts", severity: "error", line: 9, column: 1, message: "e" },
    ]);
    expect(getProblems().map((item) => item.severity)).toEqual(["error", "warning"]);
    setProblems([]);
    expect(getProblems()).toEqual([]);
  });
});
