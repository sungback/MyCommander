import { describe, expect, it, vi } from "vitest";
import type { ChecksumFileResult } from "../hooks/tauriCommands/checksumCommands";
import type { PanelState } from "../types/file";
import {
  buildCompareRows,
  diffLines,
  loadFileComparison,
  resolveCompareTargets,
  splitLines,
  type FileCompareDeps,
} from "./fileCompare";

const BOM = String.fromCharCode(0xfeff);
const NUL = String.fromCharCode(0);

const hashResult = (path: string, value: string): ChecksumFileResult => ({
  path,
  name: path,
  hashes: [{ algorithm: "sha256", value }],
  error: null,
});

describe("splitLines", () => {
  it("줄바꿈 형식(CRLF·LF·CR)과 끝 줄바꿈, BOM을 무시한다", () => {
    expect(splitLines("a\r\nb\nc\rd\n")).toEqual(["a", "b", "c", "d"]);
    expect(splitLines(BOM + "a\nb")).toEqual(["a", "b"]);
  });

  it("빈 문자열은 줄이 없고, 빈 줄은 유지한다", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\n\nb")).toEqual(["a", "", "b"]);
  });
});

describe("diffLines", () => {
  const apply = (ops: NonNullable<ReturnType<typeof diffLines>>) => ({
    left: ops.filter((op) => op.type !== "insert").map((op) => op.text),
    right: ops.filter((op) => op.type !== "delete").map((op) => op.text),
  });

  it("같은 입력이면 전부 equal이다", () => {
    const ops = diffLines(["a", "b", "c"], ["a", "b", "c"]);
    expect(ops?.map((op) => op.type)).toEqual(["equal", "equal", "equal"]);
  });

  it("삽입·삭제·수정을 찾고 줄 번호를 0부터 센다", () => {
    const ops = diffLines(["a", "b", "c"], ["a", "x", "c", "d"]);
    expect(ops).toEqual([
      { type: "equal", leftIndex: 0, rightIndex: 0, text: "a" },
      { type: "delete", leftIndex: 1, rightIndex: null, text: "b" },
      { type: "insert", leftIndex: null, rightIndex: 1, text: "x" },
      { type: "equal", leftIndex: 2, rightIndex: 2, text: "c" },
      { type: "insert", leftIndex: null, rightIndex: 3, text: "d" },
    ]);
  });

  it("한쪽이 비어 있으면 전부 삽입 또는 삭제다", () => {
    expect(diffLines([], ["a", "b"])?.map((op) => op.type)).toEqual(["insert", "insert"]);
    expect(diffLines(["a", "b"], [])?.map((op) => op.type)).toEqual(["delete", "delete"]);
    expect(diffLines([], [])).toEqual([]);
  });

  it("무작위 입력에서도 양쪽을 정확히 복원하고 최소 편집 길이를 낸다", () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed >> 8;
    };
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: random() % 12 }, () => "abc"[random() % 3]);
      const b = Array.from({ length: random() % 12 }, () => "abc"[random() % 3]);
      const ops = diffLines(a, b);
      expect(ops).not.toBeNull();
      const { left, right } = apply(ops!);
      expect(left).toEqual(a);
      expect(right).toEqual(b);

      // LCS 길이로 최소 편집 길이(삭제+삽입)를 검증한다.
      const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
      for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
          table[i][j] =
            a[i - 1] === b[j - 1]
              ? table[i - 1][j - 1] + 1
              : Math.max(table[i - 1][j], table[i][j - 1]);
        }
      }
      const edits = ops!.filter((op) => op.type !== "equal").length;
      expect(edits).toBe(a.length + b.length - 2 * table[a.length][b.length]);
    }
  });

  it("편집 비용이 한도를 넘으면 null을 돌려준다", () => {
    const a = Array.from({ length: 50 }, (_, i) => `left-${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `right-${i}`);
    expect(diffLines(a, b, 10)).toBeNull();
    expect(diffLines(a, b, 200)).not.toBeNull();
  });
});

describe("buildCompareRows", () => {
  it("삭제와 삽입을 같은 줄에 짝지어 changed로 만들고 남는 것은 removed·added로 둔다", () => {
    const ops = diffLines(["a", "b", "c", "d"], ["a", "x", "y", "d"])!;
    const { rows, stats } = buildCompareRows(ops, 3);
    expect(rows.map((row) => row.kind)).toEqual(["equal", "changed", "changed", "equal"]);
    expect(rows[1]).toMatchObject({ leftNo: 2, rightNo: 2, leftText: "b", rightText: "x" });
    expect(stats).toEqual({ added: 0, removed: 0, changed: 2 });

    const more = buildCompareRows(diffLines(["a", "b", "c"], ["a", "x"])!, 3);
    expect(more.rows.map((row) => row.kind)).toEqual(["equal", "changed", "removed"]);
    expect(more.rows[2]).toMatchObject({ leftNo: 3, rightNo: null, leftText: "c", rightText: null });
    expect(more.stats).toEqual({ added: 0, removed: 1, changed: 1 });
  });

  it("변경에서 먼 같은 줄은 접고 몇 줄을 접었는지 알려 준다", () => {
    const base = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const changed = [...base];
    changed[10] = "CHANGED";
    const { rows } = buildCompareRows(diffLines(base, changed)!, 2);
    expect(rows.map((row) => row.kind)).toEqual([
      "skip",
      "equal",
      "equal",
      "changed",
      "equal",
      "equal",
      "skip",
    ]);
    expect(rows[0]).toEqual({ kind: "skip", count: 8 });
    expect(rows.at(-1)).toEqual({ kind: "skip", count: 7 });
  });

  it("차이가 없으면 행도 통계도 비어 있다", () => {
    const { rows, stats } = buildCompareRows(diffLines(["a", "b"], ["a", "b"])!, 3);
    expect(rows).toEqual([]);
    expect(stats).toEqual({ added: 0, removed: 0, changed: 0 });
  });
});

const makePanel = (overrides: Partial<PanelState> = {}): PanelState =>
  ({
    id: "left",
    currentPath: "/left",
    files: [
      { name: "..", path: "/", kind: "directory" },
      { name: "a.txt", path: "/left/a.txt", kind: "file" },
      { name: "b.txt", path: "/left/b.txt", kind: "file" },
      { name: "dir", path: "/left/dir", kind: "directory" },
    ],
    selectedItems: new Set<string>(),
    cursorIndex: 1,
    ...overrides,
  }) as PanelState;

const makeRight = (overrides: Partial<PanelState> = {}) =>
  makePanel({
    id: "right",
    currentPath: "/right",
    files: [
      { name: "..", path: "/", kind: "directory" },
      { name: "a.txt", path: "/right/a.txt", kind: "file" },
      { name: "sub", path: "/right/sub", kind: "directory" },
    ],
    ...overrides,
  });

describe("resolveCompareTargets", () => {
  it("양쪽 패널의 커서 파일을 짝지운다", () => {
    expect(resolveCompareTargets(makePanel(), makeRight(), "left")).toEqual({
      leftPath: "/left/a.txt",
      rightPath: "/right/a.txt",
      leftName: "a.txt",
      rightName: "a.txt",
    });
  });

  it("활성 패널에서 파일 두 개를 선택하면 그 둘을 비교한다", () => {
    const left = makePanel({ selectedItems: new Set(["/left/b.txt", "/left/a.txt"]) });
    expect(resolveCompareTargets(left, makeRight(), "left")).toEqual({
      leftPath: "/left/a.txt",
      rightPath: "/left/b.txt",
      leftName: "a.txt",
      rightName: "b.txt",
    });
  });

  it("선택이 정확히 둘이 아니거나 폴더가 섞이면 null이다", () => {
    const three = makePanel({
      selectedItems: new Set(["/left/a.txt", "/left/b.txt", "/left/dir"]),
    });
    expect(resolveCompareTargets(three, makeRight(), "left")).toBeNull();
    const withDir = makePanel({ selectedItems: new Set(["/left/a.txt", "/left/dir"]) });
    expect(resolveCompareTargets(withDir, makeRight(), "left")).toBeNull();
  });

  it("커서가 폴더이거나 .. 이면 null이다", () => {
    expect(resolveCompareTargets(makePanel({ cursorIndex: 3 }), makeRight(), "left")).toBeNull();
    expect(resolveCompareTargets(makePanel(), makeRight({ cursorIndex: 2 }), "left")).toBeNull();
    expect(resolveCompareTargets(makePanel({ cursorIndex: 0 }), makeRight(), "left")).toBeNull();
  });
});

describe("loadFileComparison", () => {
  const makeDeps = (overrides: Partial<FileCompareDeps> = {}): FileCompareDeps => ({
    readFileContent: vi.fn(),
    computeChecksums: vi.fn(),
    ...overrides,
  });

  it("텍스트 파일은 줄 단위 차이를 돌려준다", async () => {
    const deps = makeDeps({
      readFileContent: vi.fn(async (path: string) => (path === "/l" ? "a\nb\n" : "a\nc\n")),
    });
    const result = await loadFileComparison(deps, "/l", "/r", "job");
    expect(result.kind).toBe("text");
    if (result.kind === "text") {
      expect(result.identical).toBe(false);
      expect(result.stats).toEqual({ added: 0, removed: 0, changed: 1 });
    }
    expect(deps.readFileContent).toHaveBeenCalledWith("/l", 5 * 1024 * 1024);
    expect(deps.computeChecksums).not.toHaveBeenCalled();
  });

  it("줄 내용은 같고 줄바꿈 형식만 다르면 그 사실을 알린다", async () => {
    const deps = makeDeps({
      readFileContent: vi.fn(async (path: string) => (path === "/l" ? "a\r\nb\r\n" : "a\nb\n")),
    });
    const result = await loadFileComparison(deps, "/l", "/r", "job");
    expect(result).toMatchObject({ kind: "text", identical: true, lineEndingsDiffer: true });
  });

  it("NUL 문자가 있으면 바이너리로 보고 해시만 비교한다", async () => {
    const deps = makeDeps({
      readFileContent: vi.fn(async () => "a" + NUL + "b"),
      computeChecksums: vi.fn(async () => [
        hashResult("/l", "aa"),
        hashResult("/r", "bb"),
      ]),
    });
    const result = await loadFileComparison(deps, "/l", "/r", "job");
    expect(result).toEqual({
      kind: "hash",
      reason: "binary",
      same: false,
      leftHash: "aa",
      rightHash: "bb",
    });
    expect(deps.computeChecksums).toHaveBeenCalledWith(["/l", "/r"], ["sha256"], "job");
  });

  it("텍스트로 읽지 못하면 사유를 남기고 해시로 대신 비교한다", async () => {
    const deps = makeDeps({
      readFileContent: vi.fn(async () => {
        throw new Error("too large");
      }),
      computeChecksums: vi.fn(async () => [
        hashResult("/l", "aa"),
        hashResult("/r", "aa"),
      ]),
    });
    const result = await loadFileComparison(deps, "/l", "/r", "job");
    expect(result).toEqual({
      kind: "hash",
      reason: "unreadable",
      readError: "too large",
      same: true,
      leftHash: "aa",
      rightHash: "aa",
    });
  });

  it("해시 계산도 실패하면 오류를 던진다", async () => {
    const deps = makeDeps({
      readFileContent: vi.fn(async () => "a" + NUL),
      computeChecksums: vi.fn(async () => [
        { path: "/l", name: "l", hashes: [], error: "permission denied" },
        hashResult("/r", "aa"),
      ]),
    });
    await expect(loadFileComparison(deps, "/l", "/r", "job")).rejects.toThrow("permission denied");
  });

  it("차이가 너무 많으면 too-different를 돌려준다", async () => {
    const left = Array.from({ length: 4000 }, (_, i) => `l${i}`).join("\n");
    const right = Array.from({ length: 4000 }, (_, i) => `r${i}`).join("\n");
    const deps = makeDeps({
      readFileContent: vi.fn(async (path: string) => (path === "/l" ? left : right)),
    });
    expect(await loadFileComparison(deps, "/l", "/r", "job")).toEqual({ kind: "too-different" });
  });

  it("손실 변환(대체 문자) 때문에 같아 보이는 파일은 해시로 다시 확인한다", async () => {
    const result = await loadFileComparison(
      {
        readFileContent: vi.fn(async () => "caf" + String.fromCharCode(0xfffd)),
        computeChecksums: vi.fn(async () => [hashResult("/l", "aa"), hashResult("/r", "bb")]),
      },
      "/l",
      "/r",
      "job"
    );
    expect(result).toMatchObject({ kind: "hash", reason: "encoding", same: false });
  });
});
