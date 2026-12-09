// 이름 변경·이동의 되돌리기(undo) 기록을 보관하는 스토어. 가장 최근 한 건만 유지한다.
import { create } from "zustand";
import { joinPath } from "../utils/path";

export type FileOperationUndoKind = "rename" | "move";

export interface FileOperationUndoEntry {
  // 작업 전 경로(되돌릴 목적지)와 작업 후 경로(되돌릴 대상).
  originalPath: string;
  currentPath: string;
}

export interface FileOperationUndoOperation {
  id: string;
  kind: FileOperationUndoKind;
  entries: FileOperationUndoEntry[];
  createdAt: number;
}

interface FileOperationUndoState {
  // 지금 되돌릴 수 있는 작업. 새 작업이 끝나면 덮어쓴다.
  lastOperation: FileOperationUndoOperation | null;
  // 이동은 작업 큐에서 비동기로 실행되므로 완료 전까지 jobId별로 보관한다.
  pendingMoveOperations: Record<string, FileOperationUndoOperation>;
  recordRenameUndo: (originalPath: string, currentPath: string) => void;
  // 일괄 이름 변경: 여러 항목을 한 번에 되돌릴 수 있게 하나의 작업으로 기록한다.
  recordBatchRenameUndo: (entries: FileOperationUndoEntry[]) => void;
  registerPendingMoveUndo: (
    jobId: string,
    entries: FileOperationUndoEntry[]
  ) => void;
  completePendingMoveUndo: (jobId: string) => void;
  discardPendingMoveUndo: (jobId: string) => void;
  clearLastOperation: () => void;
}

let undoSequence = 0;

// 경로 비교용 정규화. 한글 NFC/NFD 차이, 구분자, 끝 슬래시, 드라이브 루트를 맞춘다.
const normalizeUndoPath = (path: string) => {
  const normalized = path.normalize("NFC").replace(/\\/g, "/");
  const driveRootMatch = normalized.match(/^([A-Z]:)\/?$/);

  if (driveRootMatch) {
    return `${driveRootMatch[1]}/`;
  }

  if (normalized === "/") {
    return "/";
  }

  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
};

const areUndoPathsEquivalent = (left: string, right: string) =>
  normalizeUndoPath(left) === normalizeUndoPath(right);

export const getUndoPathBaseName = (path: string) => {
  const normalized = path.replace(/[\\/]+$/, "") || path;
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : normalized;
};

const createOperation = (
  kind: FileOperationUndoKind,
  entries: FileOperationUndoEntry[]
): FileOperationUndoOperation | null => {
  const usableEntries = entries.filter(
    (entry) =>
      entry.originalPath.length > 0 &&
      entry.currentPath.length > 0 &&
      !areUndoPathsEquivalent(entry.originalPath, entry.currentPath)
  );

  if (usableEntries.length === 0) {
    return null;
  }

  undoSequence += 1;
  return {
    id: `${kind}-${Date.now()}-${undoSequence}`,
    kind,
    entries: usableEntries,
    createdAt: Date.now(),
  };
};

/** 이동 원본·대상 경로로 되돌리기 항목을 만든다. 여러 항목이거나 대상이 폴더면 대상 폴더 아래의 같은 이름으로 본다. */
export const buildMoveUndoEntries = (
  sourcePaths: string[],
  targetPath: string,
  options: { targetIsDirectory: boolean }
): FileOperationUndoEntry[] => {
  if (sourcePaths.length === 0 || targetPath.length === 0) {
    return [];
  }

  const targetIsDirectory = options.targetIsDirectory || sourcePaths.length > 1;

  return sourcePaths.map((sourcePath) => ({
    originalPath: sourcePath,
    currentPath: targetIsDirectory
      ? joinPath(targetPath, getUndoPathBaseName(sourcePath))
      : targetPath,
  }));
};

/** 되돌리기 항목에 보일 설명 문구를 만든다. */
export const getFileOperationUndoSubtitle = (
  operation: FileOperationUndoOperation | null
) => {
  if (!operation) {
    return "No rename or move to undo";
  }

  const firstEntry = operation.entries[0];
  if (!firstEntry) {
    return "No rename or move to undo";
  }

  if (operation.kind === "rename" && operation.entries.length > 1) {
    return `Rename ${operation.entries.length} items back`;
  }

  if (operation.kind === "rename") {
    return `Rename ${getUndoPathBaseName(firstEntry.currentPath)} back to ${getUndoPathBaseName(
      firstEntry.originalPath
    )}`;
  }

  if (operation.entries.length === 1) {
    return `Move ${getUndoPathBaseName(firstEntry.currentPath)} back`;
  }

  return `Move ${operation.entries.length} items back`;
};

export const useFileOperationUndoStore = create<FileOperationUndoState>((set) => ({
  lastOperation: null,
  pendingMoveOperations: {},

  recordRenameUndo: (originalPath, currentPath) =>
    set((state) => {
      const operation = createOperation("rename", [{ originalPath, currentPath }]);
      return operation ? { lastOperation: operation } : state;
    }),

  recordBatchRenameUndo: (entries) =>
    set((state) => {
      const operation = createOperation("rename", entries);
      return operation ? { lastOperation: operation } : state;
    }),

  registerPendingMoveUndo: (jobId, entries) =>
    set((state) => {
      if (!jobId.trim()) {
        return state;
      }

      // 이동이 실패·취소될 수 있으므로 완료 전에는 lastOperation에 올리지 않는다.
      const operation = createOperation("move", entries);
      if (!operation) {
        return state;
      }

      return {
        pendingMoveOperations: {
          ...state.pendingMoveOperations,
          [jobId]: operation,
        },
      };
    }),

  completePendingMoveUndo: (jobId) =>
    set((state) => {
      const operation = state.pendingMoveOperations[jobId];
      if (!operation) {
        return state;
      }

      const { [jobId]: _completed, ...remaining } = state.pendingMoveOperations;
      return {
        lastOperation: operation,
        pendingMoveOperations: remaining,
      };
    }),

  discardPendingMoveUndo: (jobId) =>
    set((state) => {
      if (!state.pendingMoveOperations[jobId]) {
        return state;
      }

      const { [jobId]: _discarded, ...remaining } = state.pendingMoveOperations;
      return { pendingMoveOperations: remaining };
    }),

  clearLastOperation: () => set({ lastOperation: null }),
}));
