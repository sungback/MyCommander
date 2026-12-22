// 파일 목록의 마우스 기반 드래그 앤 드롭 훅: 내부 패널 간 복사·이동과 창 밖(네이티브) 드래그, 외부 파일 드롭을 묶는다.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { FileEntry } from "../../../types/file";
import { usePanelStore } from "../../../store/panelStore";
import { useDragStore } from "../../../store/dragStore";
import { coalescePanelPath } from "../../../utils/path";
import {
  resetSharedDragState,
  sharedDragState,
  sharedPanelPaths,
} from "./fileListDragSharedState";
import {
  getPanelIdFromElement,
  resolveCrossPanelDropIntent,
  resolveMouseUpTargetPanel,
  resolveSamePanelDropIntent,
} from "./fileListDragRules";
import type { VisibleEntryRow } from "../fileListRows";
import { useFileListDragActions } from "./useFileListDragActions";
import { useExternalFileDrop } from "./useExternalFileDrop";
import { useTauriFileDrop } from "./useTauriFileDrop";
import { updateFileListDragHover } from "./fileListDragHover";
import {
  EMPTY_FILE_LIST_DROP_UI_STATE,
  useFileListDropUiState,
} from "./useFileListDropUiState";
import {
  runCrossPanelDropAction,
  runSamePanelDropAction,
} from "./fileListDragDropActions";
import {
  resetDocumentDragStyles,
  startLocalDragAfterThreshold,
  startNativeDragOutsideWindow,
  type FileListDragInteractionState,
} from "./fileListDragInteraction";

// 이 거리 이하의 이동은 클릭으로 보고 드래그를 시작하지 않는다.
const DRAG_THRESHOLD_PX = 6;

export interface UseFileListDragProps {
  panelId: "left" | "right";
  accessPath: string;
  currentPath: string;
  selectedItems: Set<string>;
  visibleRows: VisibleEntryRow[];
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/** 한 패널의 드래그 상태 머신(mousedown→threshold→hover→mouseup)과 외부 드롭 핸들러를 제공한다. */
export const useFileListDrag = ({
  panelId,
  accessPath,
  currentPath,
  selectedItems,
  visibleRows,
  containerRef,
}: UseFileListDragProps) => {
  const setDragInfo = useDragStore((s) => s.setDragInfo);
  const { handleDraggedCopy, handleDraggedMove } = useFileListDragActions(panelId);
  const { dropUiState, updateDropUiState } = useFileListDropUiState();
  const [isLocalDragActive, setIsLocalDragActive] = useState(false);

  // mousedown 이후의 진행 상태. 리렌더 없이 mousemove에서 읽어야 하므로 state가 아닌 ref에 둔다.
  const dragStateRef = useRef<FileListDragInteractionState | null>(null);

  const resetDragInteraction = useCallback(() => {
    setDragInfo(null);
    resetSharedDragState();
    dragStateRef.current = null;
    setIsLocalDragActive(false);
    updateDropUiState(EMPTY_FILE_LIST_DROP_UI_STATE);
  }, [setDragInfo, updateDropUiState]);

  // 반대 패널의 mouseup 처리에서 이 패널 경로를 읽을 수 있도록 모듈 공유 저장소에 등록한다.
  useEffect(() => {
    sharedPanelPaths[panelId] = { accessPath, currentPath };

    return () => {
      sharedPanelPaths[panelId] = { accessPath: "", currentPath: "" };
    };
  }, [accessPath, currentPath, panelId]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      const activeDragInfo = useDragStore.getState().dragInfo;
      const pointer = { clientX: e.clientX, clientY: e.clientY };

      if ((state?.dragging || activeDragInfo) && containerRef.current) {
        updateFileListDragHover({
          pointer,
          container: containerRef.current,
          visibleRows,
          activeDragInfo,
          panelId,
          accessPath,
          currentPath,
          updateDropUiState,
        });
      }

      if (!state || state.nativeDragStarted) return;

      if (!state.dragging) {
        startLocalDragAfterThreshold({
          panelId,
          pointer,
          selectedState: state,
          setDragInfo,
          setIsLocalDragActive,
          thresholdPx: DRAG_THRESHOLD_PX,
          visibleRows,
        });
        return;
      }

      startNativeDragOutsideWindow({
        pointer,
        resetDragInteraction,
        selectedState: state,
      });
    };

    const handleMouseUp = (event: MouseEvent) => {
      const state = dragStateRef.current;
      if (!state) return;

      // 네이티브 드래그는 startDrag의 완료 콜백이 정리하므로 여기서는 내부 상태만 비운다.
      if (state.nativeDragStarted) {
        dragStateRef.current = null;
        return;
      }

      resetDocumentDragStyles();

      if (state.dragging) {
        const activeDragInfo = useDragStore.getState().dragInfo;
        const panelElement = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest("[data-panel-id]") as HTMLElement | null;
        const hoveredPanelFromPointer = getPanelIdFromElement(panelElement);
        const targetPanel = resolveMouseUpTargetPanel({
          sourcePanel: panelId,
          hoveredPanel: sharedDragState.hoveredPanel,
          hoveredPanelFromPointer,
        });
        const samePanelDropIntent = resolveSamePanelDropIntent({
          sourcePanel: panelId,
          targetPanel,
          activeDragInfo,
          dropTargetPath: sharedDragState.dropTargetPath,
          isDropAllowed: sharedDragState.isDropAllowed,
          blockedReason: sharedDragState.blockedReason,
        });

        if (samePanelDropIntent) {
          resetDragInteraction();
          runSamePanelDropAction({
            paths: state.paths,
            panelId,
            intent: samePanelDropIntent,
            handleDraggedCopy,
            handleDraggedMove,
          });
          return;
        }

        // 다른 패널로의 드롭은 항상 복사다(이동은 같은 패널 안에서만).
        if (targetPanel && targetPanel !== panelId) {
          const stateSnapshot = usePanelStore.getState();
          const destinationPanel =
            targetPanel === "left" ? stateSnapshot.leftPanel : stateSnapshot.rightPanel;
          const fallbackPanelPath = coalescePanelPath(
            sharedPanelPaths[targetPanel].accessPath,
            sharedPanelPaths[targetPanel].currentPath
          );
          const crossPanelDropIntent = resolveCrossPanelDropIntent({
            sourcePanel: panelId,
            targetPanel,
            activeDragInfo,
            dropTargetPath: sharedDragState.dropTargetPath,
            hoveredPanelPath: sharedDragState.hoveredPanelPath,
            fallbackPanelPath,
            destinationPanelPath: coalescePanelPath(
              destinationPanel.resolvedPath,
              destinationPanel.currentPath
            ),
            isDropAllowed: sharedDragState.isDropAllowed,
            blockedReason: sharedDragState.blockedReason,
          });

          if (crossPanelDropIntent) {
            // 차단되면 사유는 토스트로 표시된다. 드래그 상태는 어느 쪽이든 아래에서 비운다.
            runCrossPanelDropAction({
              paths: state.paths,
              intent: crossPanelDropIntent,
              handleDraggedCopy,
            });
          }
        }
      }

      resetDragInteraction();
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    accessPath,
    currentPath,
    handleDraggedCopy,
    handleDraggedMove,
    panelId,
    resetDragInteraction,
    setDragInfo,
    updateDropUiState,
    visibleRows,
    containerRef,
  ]);

  const handleMouseDown = (e: React.MouseEvent, entry: FileEntry) => {
    // ".." 행과 좌클릭 이외는 드래그 대상이 아니다.
    if (entry.name === "..") return;
    if (e.button !== 0) return;

    e.preventDefault();

    resetSharedDragState();

    // 선택된 항목을 잡았으면 선택 전체를, 아니면 잡은 항목 하나만 드래그한다.
    const pathsToDrag = selectedItems.has(entry.path)
      ? Array.from(selectedItems)
      : [entry.path];

    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      paths: pathsToDrag,
      dragging: false,
      nativeDragStarted: false,
    };
  };

  useTauriFileDrop({ accessPath, panelId, handleDraggedCopy });

  const { handleDragEnter, handleDragOver, handleDragLeave, handleDrop } =
    useExternalFileDrop({
      accessPath,
      panelId,
      handleDraggedCopy,
    });

  return {
    dropUiState,
    isLocalDragActive,
    handleMouseDown,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
};
