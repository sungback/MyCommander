// 드래그 중 포인터 위치로 드롭 대상·허용 여부를 계산해 공유 드래그 상태와 UI 상태에 반영한다.
import type { DragInfo } from "../../../store/dragStore";
import type { PanelId } from "../../../types/file";
import { findVisibleEntryAtPointer, isPointerInsideElement } from "./fileListDragPointer";
import {
  getBlockedDropReason,
  resolveSamePanelBackgroundDropTarget,
} from "./fileListDragRules";
import {
  clearSharedDropTargetForPanel,
  sharedDragState,
} from "./fileListDragSharedState";
import type { VisibleEntryRow } from "../fileListRows";
import type { FileListDropUiState } from "./useFileListDropUiState";

interface PointerPosition {
  clientX: number;
  clientY: number;
}

interface UpdateFileListDragHoverArgs {
  pointer: PointerPosition;
  container: HTMLElement;
  visibleRows: VisibleEntryRow[];
  activeDragInfo: DragInfo | null;
  panelId: PanelId;
  accessPath: string;
  currentPath: string;
  updateDropUiState: (nextState: FileListDropUiState) => void;
}

/** mousemove마다 호출되어 이 패널의 hover/드롭 대상 상태를 갱신한다. */
export const updateFileListDragHover = ({
  pointer,
  container,
  visibleRows,
  activeDragInfo,
  panelId,
  accessPath,
  currentPath,
  updateDropUiState,
}: UpdateFileListDragHoverArgs) => {
  const isOverContainer = isPointerInsideElement(pointer, container);

  // 다른 패널에서 시작한 드래그가 이 패널 위에 있으면 교차 패널 드롭 대상으로 기록한다.
  if (isOverContainer && activeDragInfo?.sourcePanel !== panelId) {
    sharedDragState.hoveredPanel = panelId;
    sharedDragState.hoveredPanelPath = accessPath || currentPath;
  }

  const { rowPath, targetEntry } = findVisibleEntryAtPointer(
    pointer,
    container,
    visibleRows
  );
  // 폴더 행만 드롭 대상이 되며, ".." 행은 제외한다.
  const canAcceptDrop =
    Boolean(targetEntry) &&
    targetEntry?.kind === "directory" &&
    targetEntry.name !== ".." &&
    Boolean(activeDragInfo);
  const samePanelBackgroundDropTarget = resolveSamePanelBackgroundDropTarget({
    isOverContainer,
    rowPath,
    activeDragInfo,
    panelId,
    accessPath,
  });

  // 같은 패널의 빈 영역 드롭은 현재 폴더로 이동하는 의미라 행 대상보다 먼저 처리한다.
  if (samePanelBackgroundDropTarget) {
    sharedDragState.dropTargetPath = samePanelBackgroundDropTarget;
    sharedDragState.isDropAllowed = true;
    sharedDragState.blockedReason = null;
    updateDropUiState({
      isPanelHovered: true,
      dropTargetPath: samePanelBackgroundDropTarget,
      isDropAllowed: true,
    });
    return;
  }

  if (isOverContainer && canAcceptDrop && activeDragInfo && targetEntry) {
    const blockedReason = getBlockedDropReason(activeDragInfo, targetEntry.path);
    const isDropAllowed = blockedReason === null;

    sharedDragState.dropTargetPath = targetEntry.path;
    sharedDragState.isDropAllowed = isDropAllowed;
    sharedDragState.blockedReason = blockedReason;
    updateDropUiState({
      isPanelHovered: true,
      dropTargetPath: targetEntry.path,
      isDropAllowed,
    });
    return;
  }

  // 드롭 대상이 없어졌으면 공유 상태의 대상·허용 값을 지운다. 다른 패널이 hover 중이면 그 값은 건드리지 않는다.
  if (
    activeDragInfo?.sourcePanel === panelId &&
    (sharedDragState.hoveredPanel === null || sharedDragState.hoveredPanel === panelId)
  ) {
    sharedDragState.dropTargetPath = null;
    sharedDragState.isDropAllowed = false;
    sharedDragState.blockedReason = null;
  } else if (sharedDragState.hoveredPanel === panelId) {
    sharedDragState.dropTargetPath = null;
    sharedDragState.isDropAllowed = false;
    sharedDragState.blockedReason = null;
  }

  if (!isOverContainer) {
    clearSharedDropTargetForPanel(panelId);
    updateDropUiState({
      isPanelHovered: false,
      dropTargetPath: null,
      isDropAllowed: false,
    });
    return;
  }

  updateDropUiState({
    isPanelHovered: true,
    dropTargetPath: null,
    isDropAllowed: false,
  });
};
