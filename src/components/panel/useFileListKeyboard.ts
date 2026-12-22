// 파일 목록의 키보드 조작: 방향키 이동·Shift 범위 선택, Insert/Space 선택, Enter 열기, 전체 선택, 타입어헤드 검색.
import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import type { DirectorySizeStatus, PanelId } from "../../types/file";
import {
  cancelManualDirectorySizeScan,
  scanDirectorySizeWithProgress,
  type UpdateEntrySizeHandler,
} from "../../hooks/manualDirectorySizeScan";
import type { DirectorySizeScanResult } from "../../hooks/tauriCommands/fileCommands";
import { showTransientToast } from "../../store/toastStore";
import { getExtension } from "../dialogs/preview/quickPreviewFileTypes";
import { isSelectableEntry, type VisibleEntryRow } from "./fileListRows";

interface UseFileListKeyboardProps {
  cancelDirSizeScan: (scanId: string) => Promise<void>;
  currentPath: string;
  cursorIndex: number;
  extendSelectionToRow: (targetIndex: number) => void;
  isActivePanel: boolean;
  moveSelectionToRow: (targetIndex: number) => void;
  onEnter: (entry: VisibleEntryRow["entry"]) => void;
  onOpenFilter?: () => void;
  onSelect: (path: string, toggle: boolean) => void;
  openPreviewDialog: (request: { panelId: PanelId; path: string }) => void;
  panelId: PanelId;
  scanDirSize: (path: string, scanId: string) => Promise<DirectorySizeScanResult>;
  setCursorIndex: (index: number) => void;
  setEntrySizeStatus: (
    panel: PanelId,
    path: string,
    status: DirectorySizeStatus
  ) => void;
  setSelection: (panel: PanelId, paths: string[]) => void;
  showHiddenFiles: boolean;
  updateEntrySize: UpdateEntrySizeHandler;
  updateEntrySizeEstimate: (
    panel: PanelId,
    path: string,
    size: number,
    status: Extract<DirectorySizeStatus, "estimated" | "partial">
  ) => void;
  updateEntrySizeProgress: (panel: PanelId, path: string, size: number) => void;
  visibleRows: VisibleEntryRow[];
}

/** 목록 컨테이너의 onKeyDown 핸들러를 반환한다. 활성 패널일 때만 동작한다. */
export const useFileListKeyboard = ({
  cancelDirSizeScan,
  currentPath,
  cursorIndex,
  extendSelectionToRow,
  isActivePanel,
  moveSelectionToRow,
  onEnter,
  onOpenFilter,
  onSelect,
  openPreviewDialog,
  panelId,
  scanDirSize,
  setCursorIndex,
  setEntrySizeStatus,
  setSelection,
  showHiddenFiles,
  updateEntrySize,
  updateEntrySizeEstimate,
  updateEntrySizeProgress,
  visibleRows,
}: UseFileListKeyboardProps) => {
  // 타입어헤드 검색어 누적 버퍼와 초기화 타이머. 렌더와 무관해 ref로 둔다.
  const searchStringRef = useRef("");
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTypeAheadTimeout = useCallback(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }
  }, []);

  const resetTypeAhead = useCallback(() => {
    searchStringRef.current = "";
    clearTypeAheadTimeout();
  }, [clearTypeAheadTimeout]);

  // 폴더·숨김 파일 표시가 바뀌면 이전 검색어가 새 목록에 남지 않게 한다.
  useEffect(() => {
    resetTypeAhead();
  }, [currentPath, resetTypeAhead, showHiddenFiles]);

  useEffect(() => resetTypeAhead, [resetTypeAhead]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isActivePanel) return;

    // "/"는 빠른 필터 입력창으로 보낸다.
    if (
      event.key === "/" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      onOpenFilter?.();
      return;
    }

    if (visibleRows.length === 0) return;

    const current = visibleRows[cursorIndex]?.entry;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (event.shiftKey) extendSelectionToRow(cursorIndex + 1);
      else moveSelectionToRow(cursorIndex + 1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (event.shiftKey) extendSelectionToRow(cursorIndex - 1);
      else moveSelectionToRow(cursorIndex - 1);
      return;
    }

    // 좌/우 방향키는 폴더 접기·펼치기가 아니라 첫/마지막 행으로 이동한다.
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveSelectionToRow(0);
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveSelectionToRow(visibleRows.length - 1);
      return;
    }

    // Insert: 현재 항목 선택을 토글하고 다음 행으로 이동한다.
    if (event.key === "Insert") {
      event.preventDefault();
      if (current) onSelect(current.path, true);
      setCursorIndex(Math.min(cursorIndex + 1, visibleRows.length - 1));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (current) onEnter(current);
      return;
    }

    // 브라우저별 Space 표기 차이(code/key)를 모두 받는다.
    const isSpaceKey =
      event.code === "Space" || event.key === " " || event.key === "Spacebar";

    if (isSpaceKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!current) return;

      const isFileEntry =
        current.kind === "file" ||
        (current.kind === "symlink" && Boolean(getExtension(current.path)));

      // 파일(확장자 있는 symlink 포함)은 미리보기, 폴더는 선택 토글과 함께 크기 계산을 시작한다.
      if (isFileEntry) {
        openPreviewDialog({ panelId, path: current.path });
        return;
      }

      onSelect(current.path, true);
      if (current.kind === "directory" && current.name !== "..") {
        // 이미 수동 계산 중이면 새로 시작하지 않고 취소만 한다(Space로 시작/취소 전환).
        cancelManualDirectorySizeScan(current.path)
          .then((cancelled) => {
            if (cancelled) {
              return null;
            }

            return scanDirectorySizeWithProgress({
              cancelDirSizeScan,
              panelId,
              path: current.path,
              scanDirSize,
              setEntrySizeStatus,
              updateEntrySize,
              updateEntrySizeEstimate,
              updateEntrySizeProgress,
            });
          })
          .catch((error) => {
            setEntrySizeStatus(panelId, current.path, "error");
            console.error("Failed to calculate dir size:", error);
            const message = error instanceof Error ? error.message : String(error);
            showTransientToast(`폴더 크기를 계산하지 못했습니다: ${message}`, {
              tone: "error",
              durationMs: 2500,
            });
          });
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.code === "KeyA") {
      event.preventDefault();
      const allPaths = visibleRows
        .map((row) => row.entry)
        .filter(isSelectableEntry)
        .map((entry) => entry.path);
      setSelection(panelId, allPaths);
      return;
    }

    // 숫자패드 +, -, *는 타입어헤드로 처리하지 않는다.
    if (
      event.code === "NumpadAdd" ||
      event.code === "NumpadSubtract" ||
      event.code === "NumpadMultiply"
    ) {
      return;
    }

    if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key !== " "
    ) {
      // 단일 문자 입력: 800ms 안에 이어 입력한 글자를 모아 이름 접두어로 검색한다.
      event.preventDefault();
      clearTypeAheadTimeout();
      searchStringRef.current += event.key.toLowerCase();
      const query = searchStringRef.current;
      const matchIndex = visibleRows.findIndex((row) =>
        row.entry.name.toLowerCase().startsWith(query)
      );
      if (matchIndex !== -1) moveSelectionToRow(matchIndex);
      searchTimeoutRef.current = setTimeout(() => {
        searchStringRef.current = "";
      }, 800);
    }
  };

  return {
    handleKeyDown,
  };
};
