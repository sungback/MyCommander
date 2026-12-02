// 파일 목록 드래그의 시작 단계: 임계값 이후 앱 내부 드래그, 창 밖으로 나가면 OS 네이티브 드래그로 전환.
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import type { PanelId } from "../../../types/file";
import { getDragIcon } from "./fileListDragIcon";
import { isPointerOutsideWindow } from "./fileListDragPointer";
import {
  getDraggedDirectoryPaths,
  hasPointerMovedBeyondThreshold,
} from "./fileListDragRules";
import type { VisibleEntryRow } from "../fileListRows";

/** mousedown 시점에 만들어지는 드래그 진행 상태. dragging은 내부 드래그, nativeDragStarted는 OS 드래그 전환 여부. */
export interface FileListDragInteractionState {
  startX: number;
  startY: number;
  paths: string[];
  dragging: boolean;
  nativeDragStarted: boolean;
}

interface DragPointer {
  clientX: number;
  clientY: number;
}

interface StartLocalDragArgs {
  panelId: PanelId;
  pointer: DragPointer;
  selectedState: FileListDragInteractionState;
  setDragInfo: (dragInfo: {
    paths: string[];
    directoryPaths: string[];
    sourcePanel: PanelId;
  }) => void;
  setIsLocalDragActive: (isActive: boolean) => void;
  thresholdPx: number;
  visibleRows: VisibleEntryRow[];
}

/** 클릭과 드래그를 구분하기 위해 포인터가 임계값을 넘은 뒤에만 내부 드래그를 시작한다. 시작했으면 true. */
export const startLocalDragAfterThreshold = ({
  panelId,
  pointer,
  selectedState,
  setDragInfo,
  setIsLocalDragActive,
  thresholdPx,
  visibleRows,
}: StartLocalDragArgs) => {
  if (selectedState.dragging) {
    return false;
  }

  if (
    !hasPointerMovedBeyondThreshold({
      startX: selectedState.startX,
      startY: selectedState.startY,
      currentX: pointer.clientX,
      currentY: pointer.clientY,
      thresholdPx,
    })
  ) {
    return false;
  }

  // 자기 하위 폴더로 드롭하는 것을 막기 위해 폴더 경로를 따로 보관한다.
  const directoryPaths = getDraggedDirectoryPaths(selectedState.paths, visibleRows);
  selectedState.dragging = true;
  setDragInfo({
    paths: selectedState.paths,
    directoryPaths,
    sourcePanel: panelId,
  });
  setIsLocalDragActive(true);
  document.body.style.cursor = "grabbing";
  document.body.style.userSelect = "none";
  return true;
};

interface StartNativeDragArgs {
  pointer: DragPointer;
  resetDragInteraction: () => void;
  selectedState: FileListDragInteractionState;
}

/** 포인터가 창 밖으로 나가면 내부 드래그를 OS 네이티브 드래그로 넘긴다(다른 앱으로 드롭). */
export const startNativeDragOutsideWindow = ({
  pointer,
  resetDragInteraction,
  selectedState,
}: StartNativeDragArgs) => {
  if (!isPointerOutsideWindow(pointer)) {
    return false;
  }

  // 이후 mouseup에서 내부 드롭 처리를 건너뛰게 하는 표시.
  selectedState.nativeDragStarted = true;
  document.body.style.cursor = "";

  startDrag({ item: selectedState.paths, icon: getDragIcon() })
    .then(() => {
      resetDragInteraction();
    })
    .catch(console.error);

  return true;
};

/** 드래그 중 body에 지정한 커서·텍스트 선택 방지 스타일을 되돌린다. */
export const resetDocumentDragStyles = () => {
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
};
