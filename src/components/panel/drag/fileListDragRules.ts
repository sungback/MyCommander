// 파일 목록 드래그의 순수 규칙 모음: 드롭 허용 여부, 대상 패널·경로 결정. UI·스토어에 의존하지 않는다.
import { DragInfo } from "../../../store/dragStore";
import { arePathsEquivalent, getPathDirectoryName, isSameOrNestedPath } from "../../../utils/path";
import { PanelId } from "../../../types/file";
import type { VisibleEntryRow } from "../fileListRows";

/** 상위 폴더가 이미 포함된 경로는 제거해 중복 처리를 막는다. */
export const collapseNestedDirectoryPaths = (paths: string[]) => {
  const collapsed: string[] = [];

  for (const path of paths) {
    if (collapsed.some((keptPath) => isSameOrNestedPath(keptPath, path))) {
      continue;
    }

    for (let index = collapsed.length - 1; index >= 0; index -= 1) {
      if (isSameOrNestedPath(path, collapsed[index])) {
        collapsed.splice(index, 1);
      }
    }

    collapsed.push(path);
  }

  return collapsed;
};

/** 모든 항목이 이미 대상 폴더 안에 있으면 빈 영역 드롭은 아무 변화가 없다. */
export const isSamePanelBackgroundNoOp = (paths: string[], targetPath: string) =>
  paths.length > 0 &&
  paths.every((path) => arePathsEquivalent(getPathDirectoryName(path), targetPath));

interface HasPointerMovedBeyondThresholdArgs {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  thresholdPx: number;
}

/** 클릭 흔들림과 드래그 의도를 구분하기 위한 거리 판정. */
export const hasPointerMovedBeyondThreshold = ({
  startX,
  startY,
  currentX,
  currentY,
  thresholdPx,
}: HasPointerMovedBeyondThresholdArgs) => {
  const dx = currentX - startX;
  const dy = currentY - startY;

  return Math.sqrt(dx * dx + dy * dy) > thresholdPx;
};

export const getDraggedDirectoryPaths = (
  paths: string[],
  visibleRows: VisibleEntryRow[]
) =>
  paths.filter((path) => {
    const entry = visibleRows.find((row) => row.entry.path === path)?.entry;
    return entry?.kind === "directory";
  });

interface ResolveSamePanelBackgroundDropTargetArgs {
  isOverContainer: boolean;
  rowPath: string | null;
  activeDragInfo: DragInfo | null;
  panelId: PanelId;
  accessPath: string;
}

/** 같은 패널 빈 영역에 드롭할 때의 대상 폴더(현재 폴더)를 반환한다. 해당 없거나 변화가 없으면 null. */
export const resolveSamePanelBackgroundDropTarget = ({
  isOverContainer,
  rowPath,
  activeDragInfo,
  panelId,
  accessPath,
}: ResolveSamePanelBackgroundDropTargetArgs) => {
  if (!isOverContainer) {
    return null;
  }

  if (rowPath) {
    return null;
  }

  if (activeDragInfo?.sourcePanel !== panelId) {
    return null;
  }

  if (isSamePanelBackgroundNoOp(activeDragInfo.paths, accessPath)) {
    return null;
  }

  return accessPath;
};

/** 자기 자신이나 자기 하위 폴더로의 드롭을 막는 사유를 반환한다. 허용이면 null. */
export const getBlockedDropReason = (
  activeDragInfo: DragInfo | null,
  targetPath: string
) => {
  if (!activeDragInfo) {
    return null;
  }

  if (activeDragInfo.paths.some((sourcePath) => arePathsEquivalent(sourcePath, targetPath))) {
    return "자기 자신에게는 복사할 수 없습니다.";
  }

  if (
    activeDragInfo.directoryPaths.some((sourceDir) =>
      isSameOrNestedPath(sourceDir, targetPath)
    )
  ) {
    return "폴더를 자기 자신 안이나 하위 폴더로 복사할 수 없습니다.";
  }

  return null;
};

export const getPanelIdFromElement = (element: Element | null): PanelId | null => {
  if (!(element instanceof HTMLElement)) {
    return null;
  }

  const panelId = element.dataset.panelId;
  return panelId === "left" || panelId === "right" ? panelId : null;
};

interface ResolveMouseUpTargetPanelArgs {
  sourcePanel: PanelId;
  hoveredPanel: PanelId | null;
  hoveredPanelFromPointer: PanelId | null;
}

/** mouseup 시 대상 패널 결정. 드래그 중 기록된 hoveredPanel을 우선하고, 없을 때만 포인터 아래 패널을 쓴다(원본 패널은 제외). */
export const resolveMouseUpTargetPanel = ({
  sourcePanel,
  hoveredPanel,
  hoveredPanelFromPointer,
}: ResolveMouseUpTargetPanelArgs): PanelId | null =>
  hoveredPanel ??
  (hoveredPanelFromPointer && hoveredPanelFromPointer !== sourcePanel
    ? hoveredPanelFromPointer
    : null);

export interface SamePanelDropIntent {
  targetPath: string;
  isDropAllowed: boolean;
  blockedReason: string | null;
  isFolderOnlyMove: boolean;
}

interface ResolveSamePanelDropIntentArgs {
  sourcePanel: PanelId;
  targetPanel: PanelId | null;
  activeDragInfo: DragInfo | null;
  dropTargetPath: string | null;
  isDropAllowed: boolean;
  blockedReason: string | null;
}

/** 원본과 같은 패널 안의 드롭(폴더로 이동/복사) 의도를 만든다. 다른 패널이 대상이면 null. */
export const resolveSamePanelDropIntent = ({
  sourcePanel,
  targetPanel,
  activeDragInfo,
  dropTargetPath,
  isDropAllowed,
  blockedReason,
}: ResolveSamePanelDropIntentArgs): SamePanelDropIntent | null => {
  if (
    targetPanel !== null ||
    activeDragInfo?.sourcePanel !== sourcePanel ||
    !dropTargetPath
  ) {
    return null;
  }

  return {
    targetPath: dropTargetPath,
    isDropAllowed,
    blockedReason,
    isFolderOnlyMove:
      activeDragInfo.directoryPaths.length > 0 &&
      activeDragInfo.directoryPaths.length === activeDragInfo.paths.length,
  };
};

export interface CrossPanelDropIntent {
  targetPanel: PanelId;
  targetPath: string;
  blockedReason: string | null;
}

interface ResolveCrossPanelDropIntentArgs {
  sourcePanel: PanelId;
  targetPanel: PanelId | null;
  activeDragInfo: DragInfo | null;
  dropTargetPath: string | null;
  hoveredPanelPath: string | null;
  fallbackPanelPath: string;
  destinationPanelPath: string;
  isDropAllowed: boolean;
  blockedReason: string | null;
}

/** 다른 패널로의 드롭 의도(대상 경로·차단 사유)를 만든다. 같은 패널이면 null. */
export const resolveCrossPanelDropIntent = ({
  sourcePanel,
  targetPanel,
  activeDragInfo,
  dropTargetPath,
  hoveredPanelPath,
  fallbackPanelPath,
  destinationPanelPath,
  isDropAllowed,
  blockedReason,
}: ResolveCrossPanelDropIntentArgs): CrossPanelDropIntent | null => {
  if (!targetPanel || targetPanel === sourcePanel) {
    return null;
  }

  // 폴더 행 위가 아니면 hover한 패널 경로, 그다음 저장된 경로, 마지막으로 패널 상태 경로 순으로 대체한다.
  const targetPath =
    dropTargetPath ??
    hoveredPanelPath ??
    (fallbackPanelPath || destinationPanelPath);
  const resolvedBlockedReason = dropTargetPath
    ? isDropAllowed
      ? null
      : blockedReason ?? "여기로는 복사할 수 없습니다."
    : getBlockedDropReason(activeDragInfo, targetPath);

  return {
    targetPanel,
    targetPath,
    blockedReason: resolvedBlockedReason,
  };
};
