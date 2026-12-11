// 한 패널의 파일 목록 컨테이너: 확장 폴더·선택·키보드·드래그·가상 스크롤 훅을 조합해 행을 그린다.
import React, { useRef } from "react";
import { FileEntry, ViewMode } from "../../types/file";
import { useFileSystem } from "../../hooks/useFileSystem";
import { useGitStatus } from "../../hooks/useGitStatus";
import { usePanelStore } from "../../store/panelStore";
import { useClipboardStore } from "../../store/clipboardStore";
import { useDialogStore } from "../../store/dialogStore";
import { useShallow } from "zustand/react/shallow";
import { clsx } from "clsx";
import { useFileListDrag } from "./drag/useFileListDrag";
import { getVisibleRows } from "./fileListRows";
import { FileListVirtualRows } from "./FileListVirtualRows";
import { useCursorEntrySync } from "./useCursorEntrySync";
import { useExpandedDirectories } from "./useExpandedDirectories";
import { useFileListKeyboard } from "./useFileListKeyboard";
import { useFileListSelection } from "./selection/useFileListSelection";
import { useFileListVirtualizer } from "./useFileListVirtualizer";

interface FileListProps {
  currentPath: string;
  accessPath: string;
  files: FileEntry[];
  selectedItems: Set<string>;
  cursorIndex: number;
  isActivePanel: boolean;
  panelId: "left" | "right";
  viewMode: ViewMode;
  emptyMessage?: string;
  onOpenFilter?: () => void;
  onSelect: (path: string, toggle: boolean) => void;
  onEnter: (entry: FileEntry) => void;
  setCursorIndex: (idx: number) => void;
}

/** 패널의 파일 목록. 상태는 훅들이 갖고 여기서는 행 계산(visibleRows)과 이벤트 연결만 한다. */
export const FileList: React.FC<FileListProps> = ({
  currentPath,
  accessPath,
  files,
  selectedItems,
  cursorIndex,
  isActivePanel,
  panelId,
  viewMode,
  emptyMessage,
  onOpenFilter,
  onSelect,
  onEnter,
  setCursorIndex,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    cancelDirSizeScan,
    estimateDirSize,
    listDirectory,
    scanDirSize,
  } = useFileSystem();
  const {
    activeTab,
    setEntrySizeStatus,
    updateEntrySize,
    updateEntrySizeEstimate,
    updateEntrySizeProgress,
    setSelection,
    selectOnly,
    clearSelection,
    showHiddenFiles,
    sizeCache,
    sizeStatusCache,
  } = usePanelStore(
    useShallow((s) => {
      const key = panelId === "left" ? "leftPanel" : "rightPanel";
      return {
        activeTab: s[key].tabs.find((t) => t.id === s[key].activeTabId),
        setEntrySizeStatus: s.setEntrySizeStatus,
        updateEntrySize: s.updateEntrySize,
        updateEntrySizeEstimate: s.updateEntrySizeEstimate,
        updateEntrySizeProgress: s.updateEntrySizeProgress,
        setSelection: s.setSelection,
        selectOnly: s.selectOnly,
        clearSelection: s.clearSelection,
        showHiddenFiles: s.showHiddenFiles,
        sizeCache: s.sizeCache,
        sizeStatusCache: s.sizeStatusCache,
      };
    })
  );
  // 탭이 새로고침될 때마다 바뀌는 값. Git 상태와 확장 폴더 목록을 다시 읽는 신호로 쓴다.
  const refreshKey = activeTab?.lastUpdated ?? 0;
  const { gitStatus } = useGitStatus(accessPath, refreshKey);
  const clipboard = useClipboardStore((s) => s.clipboard);
  // 복사가 아니라 잘라내기일 때만 행을 흐리게 표시한다.
  const cutPaths = clipboard?.operation === "cut"
    ? new Set(clipboard.paths)
    : null;
  const sortField = activeTab?.sortField ?? "name";
  const sortDirection = activeTab?.sortDirection ?? "asc";
  const expandedChildrenVersion = activeTab?.expandedChildrenVersion ?? 0;
  const focusContainer = () => {
    containerRef.current?.focus({ preventScroll: true });
  };

  const {
    childEntriesByPath,
    expandedPaths,
    toggleExpanded,
  } = useExpandedDirectories({
    currentPath,
    estimateDirSize,
    expandedChildrenVersion,
    files,
    listDirectory,
    panelId,
    refreshKey,
    showHiddenFiles,
    setCursorIndex,
    setEntrySizeStatus,
    updateEntrySizeEstimate,
    focusContainer,
  });

  // 루트 항목과 확장된 하위 항목을 합친 평면 행 목록. 선택·키보드·드래그의 인덱스 기준이다.
  const visibleRows = getVisibleRows({
    entries: files,
    expandedPaths,
    childEntriesByPath,
    sizeCache,
    sizeStatusCache,
    sortField,
    sortDirection,
  });
  const openPreviewDialog = useDialogStore((s) => s.openPreviewDialog);

  const {
    extendSelectionToRow,
    handleRowClick,
    moveSelectionToRow,
    resetSelectionAnchor,
  } = useFileListSelection({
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
  });

  const { handleKeyDown } = useFileListKeyboard({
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
  });

  const {
    dropUiState,
    isLocalDragActive,
    handleMouseDown,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = useFileListDrag({
    panelId,
    accessPath,
    currentPath,
    selectedItems,
    visibleRows,
    containerRef,
  });

  const { rowVirtualizer } = useFileListVirtualizer({
    containerRef,
    cursorIndex,
    isActivePanel,
    rowCount: visibleRows.length,
    setCursorIndex,
  });

  // 가상 스크롤의 번호 보정보다 뒤에 실행되어야 커서 항목 기준 번호가 남는다.
  useCursorEntrySync({
    panelId,
    listKey: `${activeTab?.id ?? ""}:${currentPath}`,
    visibleRows,
    cursorIndex,
  });

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      className={clsx(
        "flex-1 overflow-y-auto overflow-x-hidden bg-bg-panel focus:outline-none transition-colors duration-200 select-none",
        {
          "bg-emerald-500/5 ring-1 ring-inset ring-emerald-400/35":
            dropUiState.isPanelHovered && dropUiState.dropTargetPath && dropUiState.isDropAllowed,
          "bg-red-500/5 ring-1 ring-inset ring-red-400/35":
            dropUiState.isPanelHovered && dropUiState.dropTargetPath && !dropUiState.isDropAllowed,
        }
      )}
      // 드래그 mouseup 때 포인터 아래 패널을 찾는 데 쓴다(getPanelIdFromElement).
      data-panel-id={panelId}
      role="listbox"
      aria-label={`${panelId} file list`}
      tabIndex={0}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={(event) => {
        // 행이 아니라 빈 영역을 직접 클릭했을 때만 선택을 해제한다.
        if (event.target === event.currentTarget) {
          clearSelection(panelId);
          resetSelectionAnchor();
          focusContainer();
        }
      }}
      onKeyDown={handleKeyDown}
    >
      {visibleRows.length === 0 && emptyMessage ? (
        <div className="flex h-full min-h-32 items-center justify-center px-3 text-sm text-text-secondary">
          {emptyMessage}
        </div>
      ) : (
        <FileListVirtualRows
          cutPaths={cutPaths}
          cursorIndex={cursorIndex}
          dropUiState={dropUiState}
          gitStatus={gitStatus}
          isActivePanel={isActivePanel}
          isLocalDragActive={isLocalDragActive}
          onEnter={onEnter}
          onMouseDown={handleMouseDown}
          onRowClick={handleRowClick}
          onToggleExpand={(rowIndex, entry) => {
            void toggleExpanded(rowIndex, entry);
          }}
          selectedItems={selectedItems}
          totalHeight={rowVirtualizer.getTotalSize()}
          viewMode={viewMode}
          virtualItems={rowVirtualizer.getVirtualItems()}
          visibleRows={visibleRows}
        />
      )}
    </div>
  );
};
