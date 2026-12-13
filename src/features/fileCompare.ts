import type { ChecksumFileResult } from "../hooks/tauriCommands/checksumCommands";
import type { FileEntry, PanelId, PanelState } from "../types/file";
import { getCursorEntry } from "../store/cursorEntry";

// 텍스트로 읽어 줄 단위로 비교할 수 있는 최대 크기(Rust read_file_content의 상한과 같다).
export const MAX_COMPARE_TEXT_BYTES = 5 * 1024 * 1024;
// 한쪽 파일의 줄 수 상한. 넘으면 비교 대신 오류로 알린다.
export const MAX_COMPARE_LINES = 200_000;
// 삭제+삽입 줄 수가 이 값을 넘으면 줄 단위 비교를 포기한다. 메모리는 이 값의 제곱에 비례한다.
export const DEFAULT_MAX_DIFF_COST = 1500;
// 변경 줄 앞뒤로 보여 주는 같은 줄 수
export const DEFAULT_CONTEXT_LINES = 3;

export type DiffOp =
  | { type: "equal"; leftIndex: number; rightIndex: number; text: string }
  | { type: "delete"; leftIndex: number; rightIndex: null; text: string }
  | { type: "insert"; leftIndex: null; rightIndex: number; text: string };

const BOM_CODE = 0xfeff;

// 줄바꿈 형식(CRLF·LF·CR)과 파일 끝 줄바꿈, 맨 앞 BOM은 비교에서 무시한다.
export const splitLines = (text: string): string[] => {
  const body = text.charCodeAt(0) === BOM_CODE ? text.slice(1) : text;
  if (body === "") {
    return [];
  }
  const lines = body.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
};

const allOps = (
  type: "insert" | "delete",
  lines: string[],
  offset: number
): DiffOp[] =>
  lines.map((text, index) =>
    type === "insert"
      ? { type, leftIndex: null, rightIndex: offset + index, text }
      : { type, leftIndex: offset + index, rightIndex: null, text }
  );

/**
 * Myers 알고리즘으로 줄 단위 최소 편집 목록을 만든다.
 * 앞뒤의 같은 줄을 먼저 떼어 내고, 편집 비용이 maxCost를 넘으면 null을 돌려준다.
 */
export const diffLines = (
  left: string[],
  right: string[],
  maxCost: number = DEFAULT_MAX_DIFF_COST
): DiffOp[] | null => {
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix++;
  }

  const a = left.slice(prefix, left.length - suffix);
  const b = right.slice(prefix, right.length - suffix);
  const middle = diffMiddle(a, b, prefix, maxCost);
  if (middle === null) {
    return null;
  }

  const head: DiffOp[] = left.slice(0, prefix).map((text, index) => ({
    type: "equal",
    leftIndex: index,
    rightIndex: index,
    text,
  }));
  const tail: DiffOp[] = left.slice(left.length - suffix).map((text, index) => ({
    type: "equal",
    leftIndex: left.length - suffix + index,
    rightIndex: right.length - suffix + index,
    text,
  }));
  return [...head, ...middle, ...tail];
};

// 앞뒤를 뗀 가운데 부분을 비교한다. offset은 떼어 낸 앞부분의 줄 수다.
const diffMiddle = (
  a: string[],
  b: string[],
  offset: number,
  maxCost: number
): DiffOp[] | null => {
  const n = a.length;
  const m = b.length;
  if (n === 0) {
    return allOps("insert", b, offset);
  }
  if (m === 0) {
    return allOps("delete", a, offset);
  }

  const max = Math.min(n + m, maxCost);
  const center = max + 1;
  const v = new Int32Array(2 * max + 3);
  // 각 d 단계가 시작될 때의 v를 저장해 두었다가 되짚는다.
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const index = center + k;
      let x =
        k === -d || (k !== d && v[index - 1] < v[index + 1]) ? v[index + 1] : v[index - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[index] = x;
      if (x >= n && y >= m) {
        return backtrack(trace, a, b, offset, center, d);
      }
    }
  }
  return null;
};

const backtrack = (
  trace: Int32Array[],
  a: string[],
  b: string[],
  offset: number,
  center: number,
  finalD: number
): DiffOp[] => {
  const reversed: DiffOp[] = [];
  let x = a.length;
  let y = b.length;

  for (let d = finalD; d >= 0; d--) {
    const v = trace[d];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && v[center + k - 1] < v[center + k + 1]) ? k + 1 : k - 1;
    const prevX = v[center + prevK];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      reversed.push({
        type: "equal",
        leftIndex: offset + x,
        rightIndex: offset + y,
        text: a[x],
      });
    }
    if (d > 0) {
      if (x === prevX) {
        reversed.push({
          type: "insert",
          leftIndex: null,
          rightIndex: offset + prevY,
          text: b[prevY],
        });
      } else {
        reversed.push({
          type: "delete",
          leftIndex: offset + prevX,
          rightIndex: null,
          text: a[prevX],
        });
      }
    }
    x = prevX;
    y = prevY;
  }

  return reversed.reverse();
};

export type CompareRow =
  | {
      kind: "equal" | "changed" | "removed" | "added";
      // 화면에 보이는 1부터 센 줄 번호
      leftNo: number | null;
      rightNo: number | null;
      leftText: string | null;
      rightText: string | null;
    }
  | { kind: "skip"; count: number };

// 줄 수 통계. 수정된 줄은 changed에만 세고 added·removed에는 세지 않는다.
export interface CompareStats {
  added: number;
  removed: number;
  changed: number;
}

/**
 * 편집 목록을 좌우 나란히 보는 행으로 바꾼다. 같은 줄은 변경 앞뒤 contextLines줄만 남기고 접는다.
 * 한 변경 묶음의 삭제와 삽입은 앞에서부터 짝지어 changed 행으로 만든다.
 */
export const buildCompareRows = (
  ops: DiffOp[],
  contextLines: number = DEFAULT_CONTEXT_LINES
): { rows: CompareRow[]; stats: CompareStats } => {
  const rows: CompareRow[] = [];
  const stats: CompareStats = { added: 0, removed: 0, changed: 0 };
  const equalRow = (op: DiffOp): CompareRow => ({
    kind: "equal",
    leftNo: (op.leftIndex ?? 0) + 1,
    rightNo: (op.rightIndex ?? 0) + 1,
    leftText: op.text,
    rightText: op.text,
  });

  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "equal") {
      let j = i;
      while (j < ops.length && ops[j].type === "equal") {
        j++;
      }
      const length = j - i;
      const isFirst = i === 0;
      const isLast = j === ops.length;
      if (!(isFirst && isLast)) {
        const head = isFirst ? 0 : contextLines;
        const tail = isLast ? 0 : contextLines;
        if (length <= head + tail) {
          for (let p = i; p < j; p++) rows.push(equalRow(ops[p]));
        } else {
          for (let p = i; p < i + head; p++) rows.push(equalRow(ops[p]));
          rows.push({ kind: "skip", count: length - head - tail });
          for (let p = j - tail; p < j; p++) rows.push(equalRow(ops[p]));
        }
      }
      i = j;
      continue;
    }

    const deleted: DiffOp[] = [];
    const inserted: DiffOp[] = [];
    while (i < ops.length && ops[i].type !== "equal") {
      (ops[i].type === "delete" ? deleted : inserted).push(ops[i]);
      i++;
    }
    const paired = Math.min(deleted.length, inserted.length);
    for (let p = 0; p < paired; p++) {
      rows.push({
        kind: "changed",
        leftNo: (deleted[p].leftIndex ?? 0) + 1,
        rightNo: (inserted[p].rightIndex ?? 0) + 1,
        leftText: deleted[p].text,
        rightText: inserted[p].text,
      });
    }
    for (let p = paired; p < deleted.length; p++) {
      rows.push({
        kind: "removed",
        leftNo: (deleted[p].leftIndex ?? 0) + 1,
        rightNo: null,
        leftText: deleted[p].text,
        rightText: null,
      });
    }
    for (let p = paired; p < inserted.length; p++) {
      rows.push({
        kind: "added",
        leftNo: null,
        rightNo: (inserted[p].rightIndex ?? 0) + 1,
        leftText: null,
        rightText: inserted[p].text,
      });
    }
    // 수정(짝지은 줄)은 추가·삭제에 중복해서 세지 않는다.
    stats.changed += paired;
    stats.removed += deleted.length - paired;
    stats.added += inserted.length - paired;
  }

  return { rows, stats };
};

export interface FileCompareTargets {
  leftPath: string;
  rightPath: string;
  leftName: string;
  rightName: string;
}

const normalizePath = (path: string) => path.normalize("NFC");

const toTargets = (left: FileEntry, right: FileEntry): FileCompareTargets => ({
  leftPath: left.path,
  rightPath: right.path,
  leftName: left.name,
  rightName: right.name,
});

const getCursorFile = (panel: PanelState): FileEntry | null => {
  const entry = getCursorEntry(panel);
  return entry && entry.name !== ".." && entry.kind === "file" ? entry : null;
};

/**
 * 비교할 파일 두 개를 정한다.
 * 활성 패널에서 파일을 정확히 두 개 선택했으면 그 둘을, 아니면 양쪽 패널의 커서 파일을 쓴다.
 * 선택이 있는데 파일 둘이 아니면 의도를 알 수 없으므로 null이다.
 */
export const resolveCompareTargets = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  activePanelId: PanelId
): FileCompareTargets | null => {
  const activePanel = activePanelId === "left" ? leftPanel : rightPanel;
  if (activePanel.selectedItems.size > 0) {
    if (activePanel.selectedItems.size !== 2) {
      return null;
    }
    const selected = new Set(Array.from(activePanel.selectedItems, normalizePath));
    const entries = activePanel.files.filter(
      (entry) => entry.name !== ".." && selected.has(normalizePath(entry.path))
    );
    if (entries.length !== 2 || entries.some((entry) => entry.kind !== "file")) {
      return null;
    }
    return toTargets(entries[0], entries[1]);
  }

  const left = getCursorFile(leftPanel);
  const right = getCursorFile(rightPanel);
  return left && right ? toTargets(left, right) : null;
};

export interface FileCompareDeps {
  readFileContent: (path: string, maxBytes?: number) => Promise<string>;
  computeChecksums: (
    paths: string[],
    algorithms: ["sha256"],
    jobId: string
  ) => Promise<ChecksumFileResult[]>;
}

export type FileComparison =
  | {
      kind: "text";
      identical: boolean;
      // 줄 내용은 같지만 줄바꿈 형식(CRLF/LF)이나 BOM 때문에 바이트는 다른 경우
      lineEndingsDiffer: boolean;
      rows: CompareRow[];
      stats: CompareStats;
    }
  | { kind: "too-different" }
  | {
      kind: "hash";
      reason: "binary" | "encoding";
      same: boolean;
      leftHash: string;
      rightHash: string;
    }
  | {
      kind: "hash";
      reason: "unreadable";
      readError: string;
      same: boolean;
      leftHash: string;
      rightHash: string;
    };

const NUL_CHAR = String.fromCharCode(0);
// UTF-8이 아닌 바이트를 읽을 때 대신 들어가는 문자
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

const compareByHash = async (
  deps: FileCompareDeps,
  leftPath: string,
  rightPath: string,
  jobId: string
) => {
  const results = await deps.computeChecksums([leftPath, rightPath], ["sha256"], jobId);
  const hashes = [leftPath, rightPath].map((path, index) => {
    const result = results[index];
    const value = result?.hashes[0]?.value;
    if (!result || result.error || !value) {
      throw new Error(result?.error ?? `${path}의 해시를 계산하지 못했습니다.`);
    }
    return value;
  });
  return { same: hashes[0] === hashes[1], leftHash: hashes[0], rightHash: hashes[1] };
};

/**
 * 두 파일을 읽어 비교 결과를 만든다. 텍스트는 줄 단위로 비교하고, 바이너리이거나 텍스트로
 * 읽지 못하는 파일(너무 큰 파일 등)은 SHA-256으로 같은지만 확인한다.
 */
export const loadFileComparison = async (
  deps: FileCompareDeps,
  leftPath: string,
  rightPath: string,
  jobId: string
): Promise<FileComparison> => {
  let leftText: string;
  let rightText: string;
  try {
    [leftText, rightText] = await Promise.all([
      deps.readFileContent(leftPath, MAX_COMPARE_TEXT_BYTES),
      deps.readFileContent(rightPath, MAX_COMPARE_TEXT_BYTES),
    ]);
  } catch (error) {
    const readError = error instanceof Error ? error.message : String(error);
    return {
      kind: "hash",
      reason: "unreadable",
      readError,
      ...(await compareByHash(deps, leftPath, rightPath, jobId)),
    };
  }

  if (leftText.includes(NUL_CHAR) || rightText.includes(NUL_CHAR)) {
    return {
      kind: "hash",
      reason: "binary",
      ...(await compareByHash(deps, leftPath, rightPath, jobId)),
    };
  }

  const leftLines = splitLines(leftText);
  const rightLines = splitLines(rightText);
  if (leftLines.length > MAX_COMPARE_LINES || rightLines.length > MAX_COMPARE_LINES) {
    return { kind: "too-different" };
  }

  const ops = diffLines(leftLines, rightLines);
  if (ops === null) {
    return { kind: "too-different" };
  }

  const { rows, stats } = buildCompareRows(ops);
  const identical = stats.added === 0 && stats.removed === 0 && stats.changed === 0;
  // 서로 다른 바이트가 같은 대체 문자로 바뀌었을 수 있으므로 "같음"은 해시로 다시 확인한다.
  if (identical && leftText.includes(REPLACEMENT_CHAR)) {
    const hashes = await compareByHash(deps, leftPath, rightPath, jobId);
    if (!hashes.same) {
      return { kind: "hash", reason: "encoding", ...hashes };
    }
  }
  return {
    kind: "text",
    identical,
    lineEndingsDiffer: identical && leftText !== rightText,
    rows,
    stats,
  };
};
