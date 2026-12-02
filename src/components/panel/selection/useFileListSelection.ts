// 파일 목록의 행 선택 로직(단일·Ctrl/Cmd 토글·Shift 범위·키보드 이동)과 범위 선택 기준점(anchor)을 관리한다.
import { useEffect, useRef, type MouseEvent } from "react";
import type { FileEntry, PanelId } from "../../../types/file";
import { isSelectableEntry, type VisibleEntryRow } from "../fileListRows";

interface UseFileListSelectionProps {
  clearSelection: (panel: PanelId) => void;
  currentPath: string;
  cursorIndex: number;
  focusContainer: () => void;
  onSelect: (path: string, toggle: boolean) => void;
  panelId: PanelId;
  selectedItems: Set<string>;
  selectOnly: (panel: PanelId, path: string | null) => void;
  setCursorIndex: (index: number) => void;
  setSelection: (panel: PanelId, paths: string[]) => void;
  showHiddenFiles: boolean;
  visibleRows: VisibleEntryRow[];
}

// 목록 범위를 벗어난 인덱스를 첫/마지막 행으로 보정한다.
const clampRowIndex = (targetIndex: number, rowCount: number) =>
  Math.min(Math.max(targetIndex, 0), rowCount - 1);

/** 선택 동작 핸들러를 반환한다. 선택 불가 항목(isSelectableEntry가 false)은 선택하지 않고 선택을 해제한다. */
export const useFileListSelection = ({
  clearSelection,
  currentPath,
  cursorIndex,
  focusContainer,
  onSelect,
  panelId,
  selectedItems,
  selectOnly,
  setCursorIndex,
  setSelection,
  showHiddenFiles,
  visibleRows,
}: UseFileListSelectionProps) => {
  // Shift 범위 선택의 시작 행. 경로·숨김 파일 표시가 바뀌면 행 인덱스 의미가 달라지므로 아래에서 초기화한다.
  const selectionAnchorIndexRef = useRef<number | null>(null);

  useEffect(() => {
    selectionAnchorIndexRef.current = null;
  }, [currentPath, showHiddenFiles]);

  const getRangePaths = (startIndex: number, endIndex: number) => {
    const start = Math.min(startIndex, endIndex);
    const end = Math.max(startIndex, endIndex);

    return visibleRows
      .slice(start, end + 1)
      .map((row) => row.entry)
      .filter(isSelectableEntry)
      .map((entry) => entry.path);
  };

  const moveSelectionToRow = (targetIndex: number) => {
    if (visibleRows.length === 0) return;

    const nextIndex = clampRowIndex(targetIndex, visibleRows.length);
    const nextEntry = visibleRows[nextIndex]?.entry;
    setCursorIndex(nextIndex);
    selectionAnchorIndexRef.current = nextIndex;

    if (!nextEntry) return;
    if (isSelectableEntry(nextEntry)) {
      selectOnly(panelId, nextEntry.path);
      return;
    }

    clearSelection(panelId);
  };

  const extendSelectionToRow = (targetIndex: number) => {
    if (visibleRows.length === 0) return;

    const nextIndex = clampRowIndex(targetIndex, visibleRows.length);
    // 기준점이 없으면 현재 커서 위치에서 범위를 시작한다.
    const anchorIndex = selectionAnchorIndexRef.current ?? cursorIndex;
    const rangePaths = getRangePaths(anchorIndex, nextIndex);
    setCursorIndex(nextIndex);
    setSelection(panelId, rangePaths);
  };

  const handleRowClick = (
    event: MouseEvent<HTMLDivElement>,
    rowIndex: number,
    entry: FileEntry
  ) => {
    setCursorIndex(rowIndex);
    focusContainer();

    if (!isSelectableEntry(entry)) {
      clearSelection(panelId);
      selectionAnchorIndexRef.current = null;
      return;
    }

    // Cmd(macOS)와 Ctrl(그 외)을 모두 추가 선택 키로 받는다.
    const additiveSelection = event.metaKey || event.ctrlKey;

    if (event.shiftKey) {
      const anchorIndex =
        selectionAnchorIndexRef.current ?? cursorIndex ?? rowIndex;
      const rangePaths = getRangePaths(anchorIndex, rowIndex);
      // Shift 범위 선택은 기준점을 바꾸지 않는다. Ctrl/Cmd를 함께 누르면 기존 선택에 범위를 합친다.
      if (additiveSelection) {
        const mergedPaths = new Set(selectedItems);
        rangePaths.forEach((path) => mergedPaths.add(path));
        setSelection(panelId, Array.from(mergedPaths));
      } else {
        setSelection(panelId, rangePaths);
      }
      return;
    }

    selectionAnchorIndexRef.current = rowIndex;

    if (additiveSelection) {
      onSelect(entry.path, true);
      return;
    }

    selectOnly(panelId, entry.path);
  };

  const resetSelectionAnchor = () => {
    selectionAnchorIndexRef.current = null;
  };

  return {
    extendSelectionToRow,
    handleRowClick,
    moveSelectionToRow,
    resetSelectionAnchor,
  };
};
