// 패널 우클릭 처리: 대상 행을 커서·선택에 반영하고, 대상에 맞는 항목 활성 조건으로 네이티브 컨텍스트 메뉴를 연다.
import { useEffect, type RefObject } from "react";
import { getErrorMessage, useFileSystem } from "../../hooks/useFileSystem";
import { isManualDirectorySizeScanActive } from "../../hooks/manualDirectorySizeScan";
import { useContextMenuStore } from "../../store/contextMenuStore";
import type { FileEntry, PanelId } from "../../types/file";
import { hasDecomposedUnicodeFilename } from "../../utils/unicodeFilename";
import {
  findFileEntryElement,
  getFileEntryIndex,
  readFileEntryFromElement,
} from "./fileEntryElement";

interface UsePanelContextMenuProps {
  files: FileEntry[];
  panelId: PanelId;
  panelRef: RefObject<HTMLDivElement | null>;
  selectOnly: (panel: PanelId, path: string | null) => void;
  selectedItems: Set<string>;
  setActivePanel: (panel: PanelId) => void;
  setCursor: (panel: PanelId, index: number) => void;
}

// 우클릭한 항목이 선택 안에 있으면 선택 전체, 아니면 그 항목 하나만 대상이 된다. 빈 영역이면 현재 선택 수.
const getContextMenuSelectionCount = (
  selectedItems: Set<string>,
  targetPath: string | null
) => {
  if (!targetPath) {
    return selectedItems.size;
  }

  return selectedItems.has(targetPath) ? selectedItems.size : 1;
};

// 패널 files에는 루트 항목만 있으므로, 확장된 하위 항목은 DOM의 data-entry-* 정보로 대체해 읽는다.
const findContextMenuTargetEntry = (
  files: FileEntry[],
  entryElement: HTMLElement | null,
  entryPath: string | null
) => {
  if (!entryPath) {
    return null;
  }

  return (
    files.find(
      (entry) => entry.path.normalize("NFC") === entryPath.normalize("NFC")
    ) ??
    readFileEntryFromElement(entryElement)
  );
};

/** 패널 요소에 contextmenu 리스너를 등록해 우클릭 대상 선택과 메뉴 표시를 처리한다. */
export const usePanelContextMenu = ({
  files,
  panelId,
  panelRef,
  selectOnly,
  selectedItems,
  setActivePanel,
  setCursor,
}: UsePanelContextMenuProps) => {
  const fs = useFileSystem();
  const openContextMenu = useContextMenuStore((state) => state.openContextMenu);

  useEffect(() => {
    const panelElement = panelRef.current;
    if (!panelElement) {
      return;
    }

    const handleContextMenu = (event: MouseEvent) => {
      // 브라우저 기본 메뉴를 막고 앱 메뉴만 쓴다.
      event.preventDefault();
      event.stopPropagation();

      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }

      setActivePanel(panelId);

      const entryElement = findFileEntryElement(target);
      const entryPath = entryElement?.dataset.entryPath ?? null;
      const entryIndex = getFileEntryIndex(entryElement);
      const targetWasSelected = entryPath
        ? selectedItems.has(entryPath)
        : false;

      if (entryPath) {
        if (entryIndex !== null && Number.isFinite(entryIndex)) {
          setCursor(panelId, entryIndex);
        }

        // 이미 선택된 항목을 우클릭하면 다중 선택을 유지해 선택 전체에 작업할 수 있게 한다.
        if (!targetWasSelected) {
          selectOnly(panelId, entryPath);
        }
      }

      const targetEntry = findContextMenuTargetEntry(
        files,
        entryElement,
        entryPath
      );

      openContextMenu({
        panelId,
        targetPath: entryPath,
        targetEntry,
        x: event.clientX,
        y: event.clientY,
      });

      const selectedCount = getContextMenuSelectionCount(
        selectedItems,
        entryPath
      );
      // 메뉴 항목 활성 조건. ".."는 대상에서 제외하고, ZIP 생성은 폴더이거나 다중 선택일 때만 허용한다.
      const canCreateZip = Boolean(
        targetEntry &&
          targetEntry.name !== ".." &&
          (targetEntry.kind === "directory" || selectedCount > 1)
      );
      const canExtractZip = Boolean(
        targetEntry &&
          targetEntry.kind === "file" &&
          targetEntry.name.toLowerCase().endsWith(".zip")
      );
      const canCalculateSize = Boolean(
        targetEntry && targetEntry.name !== ".." && targetEntry.kind === "directory"
      );
      const isCalculatingSize = Boolean(
        entryPath && isManualDirectorySizeScanActive(entryPath)
      );

      void fs
        .showContextMenu({
          x: event.clientX,
          y: event.clientY,
          hasTargetItem: entryPath !== null,
          canRename: Boolean(targetEntry && targetEntry.name !== ".."),
          // 분해형(NFD) 유니코드 이름일 때만 정규화 메뉴를 활성화한다. 자동 변환은 하지 않는다.
          canNormalizeFilename: Boolean(
            targetEntry &&
              targetEntry.name !== ".." &&
              hasDecomposedUnicodeFilename(targetEntry.name)
          ),
          canCalculateSize,
          isCalculatingSize,
          canCreateZip,
          canExtractZip,
        })
        .catch((error) => {
          console.error("Failed to show context menu:", error);
          window.alert(getErrorMessage(error, "컨텍스트 메뉴를 열지 못했습니다."));
        });
    };

    // 캡처 단계로 등록해 하위 요소의 핸들러보다 먼저 처리한다.
    panelElement.addEventListener("contextmenu", handleContextMenu, true);
    return () => {
      panelElement.removeEventListener("contextmenu", handleContextMenu, true);
    };
  }, [
    files,
    fs,
    openContextMenu,
    panelId,
    panelRef,
    selectOnly,
    selectedItems,
    setActivePanel,
    setCursor,
  ]);
};
