// 패널 하나를 조립하는 최상위 컴포넌트: 드라이브·탭·주소·필터·헤더·목록과 디렉터리 로딩·크기 계산·우클릭 훅을 연결하고, 항목 열기(Enter)를 처리한다.
import React, { useCallback, useRef, useState } from "react";
import { usePanelStore } from "../../store/panelStore";
import { AddressBar } from "./AddressBar";
import { ColumnHeader } from "./ColumnHeader";
import { FileList } from "./FileList";
import { clsx } from "clsx";
import { DriveList } from "./DriveList";
import { TabBar } from "./TabBar";
import { getErrorMessage, useFileSystem } from "../../hooks/useFileSystem";
import { getPanelAccessPath } from "../../utils/panelPath";
import {
  enterArchiveEntry,
  isArchiveEntry,
  isDmgEntry,
  isZipArchiveEntry,
} from "./archiveEnter";
import { notifyDrivesChanged } from "./driveEvents";
import type { FileEntry } from "../../types/file";
import { useBackgroundDirSizes } from "./size/useBackgroundDirSizes";
import { useDirectoryLoader } from "./useDirectoryLoader";
import { FileListSkeleton } from "./FileListSkeleton";
import { usePanelContextMenu } from "./usePanelContextMenu";
import { QuickFilterBar } from "./QuickFilterBar";
import { useQuickFilter } from "./useQuickFilter";

interface FilePanelProps {
  id: "left" | "right";
}

/** left/right 중 한 패널의 전체 UI. */
export const FilePanel: React.FC<FilePanelProps> = ({ id }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  // 첫 로딩처럼 목록이 비어 있을 때만 스켈레톤을 보여 주기 위한 상태(아래 렌더 참고).
  const [isDirLoading, setIsDirLoading] = useState(true);
  const onLoadStart = useCallback(() => setIsDirLoading(true), []);
  const onLoadEnd = useCallback(() => setIsDirLoading(false), []);
  const panelState = usePanelStore((s) => id === "left" ? s.leftPanel : s.rightPanel);
  const activePanelId = usePanelStore((s) => s.activePanel);
  const showHiddenFiles = usePanelStore((s) => s.showHiddenFiles);
  const viewMode = usePanelStore((s) => s.panelViewModes[id]);
  const setActivePanel = usePanelStore((s) => s.setActivePanel);
  const toggleSelection = usePanelStore((s) => s.toggleSelection);
  const setCursor = usePanelStore((s) => s.setCursor);
  const setPath = usePanelStore((s) => s.setPath);
  const setFiles = usePanelStore((s) => s.setFiles);
  const setResolvedPath = usePanelStore((s) => s.setResolvedPath);
  const setPendingCursorName = usePanelStore((s) => s.setPendingCursorName);
  const refreshPanel = usePanelStore((s) => s.refreshPanel);
  const setEntrySizeStatus = usePanelStore((s) => s.setEntrySizeStatus);
  const updateEntrySize = usePanelStore((s) => s.updateEntrySize);
  const updateEntrySizeEstimate = usePanelStore((s) => s.updateEntrySizeEstimate);
  const updateEntrySizeProgress = usePanelStore((s) => s.updateEntrySizeProgress);
  const sizeCacheStale = usePanelStore((s) => s.sizeCacheStale);
  const selectOnly = usePanelStore((s) => s.selectOnly);
  const setSelection = usePanelStore((s) => s.setSelection);
  const fs = useFileSystem();

  const isActive = activePanelId === id;
  const {
    filterInputRef,
    quickFilterQuery,
    isQuickFilterActive,
    filteredFiles,
    totalFilterableFiles,
    handleQuickFilterChange,
    handleClearQuickFilter,
    focusQuickFilter,
  } = useQuickFilter({
    panelId: id,
    files: panelState.files,
    currentPath: panelState.currentPath,
    selectedItems: panelState.selectedItems,
    cursorIndex: panelState.cursorIndex,
    setActivePanel,
    setCursor,
    setSelection,
  });

  useDirectoryLoader({
    activeTabId: panelState.activeTabId,
    currentPath: panelState.currentPath,
    lastUpdated: panelState.lastUpdated,
    panelId: id,
    setFiles,
    setPath,
    setResolvedPath,
    showHiddenFiles,
    onLoadStart,
    onLoadEnd,
  });

  useBackgroundDirSizes({
    activeTabId: panelState.activeTabId,
    currentPath: panelState.currentPath,
    files: panelState.files,
    lastUpdated: panelState.lastUpdated,
    panelId: id,
    sizeCacheStale,
    setEntrySizeStatus,
    updateEntrySize,
    updateEntrySizeEstimate,
    updateEntrySizeProgress,
  });

  usePanelContextMenu({
    files: panelState.files,
    panelId: id,
    panelRef,
    selectOnly,
    selectedItems: panelState.selectedItems,
    setActivePanel,
    setCursor,
  });

  // Enter/더블클릭 처리: 폴더 이동, 압축·디스크 이미지 열기, 그 외 파일은 기본 앱으로 연다.
  const handleEnter = async (entry: FileEntry) => {
    const openDirectoryEntry = async (targetPath: string) => {
      let resolvedPath = targetPath;

      try {
        resolvedPath = await fs.resolvePath(targetPath);
      } catch (error) {
        console.warn(`Failed to resolve path for ${targetPath}:`, error);
      }

      // 해석된 경로와 표시 경로를 차례로 시도한다. 성공해도 패널에는 표시 경로(targetPath)를 유지한다.
      const candidatePaths = Array.from(
        new Set([resolvedPath, targetPath].filter((path) => path.length > 0))
      );

      let lastError: unknown = null;
      for (const candidatePath of candidatePaths) {
        try {
          await fs.listDirectory(candidatePath, showHiddenFiles);
          setPath(id, targetPath);
          return true;
        } catch (error) {
          lastError = error;
        }
      }

      throw lastError ?? new Error(`${targetPath} 폴더를 열지 못했습니다.`);
    };

    if (entry.kind === "directory" || entry.kind === "symlink") {
      // 상위로 갈 때는 방금 있던 폴더 이름을 넘겨 이동 후 그 항목에 커서를 둔다.
      if (entry.name === "..") {
        const currentName = panelState.currentPath
          .replace(/[\\/]+$/, "")
          .replace(/\\/g, "/")
          .split("/")
          .pop();
        setPath(id, entry.path, currentName);
        return;
      }

      try {
        await openDirectoryEntry(entry.path);
        return;
      } catch (error) {
        console.error(`Failed to enter directory ${entry.path}:`, error);
        window.alert(getErrorMessage(error, `${entry.path} 폴더를 열지 못했습니다.`));
        return;
      }
    } else {
      const isZipArchive = isZipArchiveEntry(entry);

      if (!isArchiveEntry(entry)) {
        try {
          await fs.openFile(entry.path);
        } catch (error) {
          console.error("Failed to open file:", error);
          window.alert(getErrorMessage(error, `${entry.path} 파일을 열지 못했습니다.`));
        }
        return;
      }

      try {
        await enterArchiveEntry({
          entry,
          fs,
          onZipExtracted: isZipArchive
            ? () => {
                // 압축 해제 결과 폴더가 생기면 목록을 갱신하고 그 이름으로 커서를 옮긴다.
                setPendingCursorName(id, entry.name);
                refreshPanel(id);
              }
            : undefined,
        });
        if (isDmgEntry(entry)) {
          // 디스크 이미지(.dmg)는 마운트되어 드라이브 목록이 바뀐다.
          notifyDrivesChanged();
        }
      } catch (error) {
        console.error("Failed to open archive file:", error);
        window.alert(
          getErrorMessage(
            error,
            isZipArchive
              ? "Failed to extract zip archive."
              : "Failed to open disk image."
          )
        );
      }
    }
  };

  return (
    <div
      ref={panelRef}
      aria-busy={isDirLoading}
      aria-label={`${id} file panel`}
      className={clsx(
        "flex-1 flex flex-col min-w-0 h-full overflow-hidden transition-opacity bg-bg-panel"
      )}
      // 자식이 클릭을 처리하더라도 패널 어디를 눌러도 먼저 활성 패널이 되게 캡처 단계에서 처리한다.
      onClickCapture={() => {
        if (!isActive) {
          setActivePanel(id);
        }
      }}
    >
      <DriveList panelId={id} />
      <TabBar panelId={id} />
      <AddressBar panelId={id} />
      <QuickFilterBar
        inputRef={filterInputRef}
        isActive={isActive}
        query={quickFilterQuery}
        resultCount={isQuickFilterActive ? filteredFiles.length : totalFilterableFiles}
        totalCount={totalFilterableFiles}
        onChange={handleQuickFilterChange}
        onClear={handleClearQuickFilter}
      />
      {viewMode === "detailed" ? (
        <ColumnHeader
          sortField={panelState.sortField}
          sortDirection={panelState.sortDirection}
          onSort={(field) => usePanelStore.getState().setSort(id, field)}
        />
      ) : null}
      {/* 이미 보여 줄 목록이 있으면 로딩 중에도 스켈레톤으로 바꾸지 않는다. */}
      {isDirLoading && panelState.files.length === 0 ? (
        <FileListSkeleton />
      ) : (
        <FileList
          currentPath={panelState.currentPath}
          accessPath={getPanelAccessPath(panelState)}
          files={filteredFiles}
          selectedItems={panelState.selectedItems}
          cursorIndex={panelState.cursorIndex}
          isActivePanel={isActive}
          panelId={id}
          viewMode={viewMode}
          emptyMessage={isQuickFilterActive ? "일치하는 항목 없음" : undefined}
          onOpenFilter={focusQuickFilter}
          onSelect={(path, _toggle) => toggleSelection(id, path)}
          onEnter={handleEnter}
          setCursorIndex={(idx) => setCursor(id, idx)}
        />
      )}
    </div>
  );
};
