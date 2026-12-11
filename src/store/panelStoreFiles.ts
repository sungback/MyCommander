// 패널 파일 목록·정렬·폴더 크기 표시를 갱신하는 순수 리듀서 모음. 상태를 직접 바꾸지 않고 새 PanelState를 돌려준다.
import type {
  DirectorySizeStatus,
  FileEntry,
  PanelState,
  SortField,
} from "../types/file";
import { getPathDirectoryName } from "../utils/path";
import {
  applyCachedSizes,
  normalizePathKey,
  preserveCursorIndex,
  sortEntries,
  syncPanelWithActiveTab,
  updateActiveTab,
  updatePanelEntrySize,
  updatePanelEntrySizeStatus,
} from "../utils/panelHelpers";
import { resolveCursorIndex } from "./cursorEntry";

/** 활성 탭의 목록을 교체한다. 캐시된 폴더 크기를 입히고 정렬하며 커서를 유지한다. */
export const setPanelFiles = (
  panelState: PanelState,
  files: FileEntry[],
  sizeCache: Record<string, number>,
  sizeStatusCache: Record<string, DirectorySizeStatus>
): PanelState =>
  updateActiveTab(panelState, (tab) => {
    const filesWithCachedSizes = applyCachedSizes(
      files,
      sizeCache,
      sizeStatusCache
    );
    const sortedFiles = sortEntries(
      filesWithCachedSizes,
      tab.sortField,
      tab.sortDirection
    );

    // 목록이 다시 로드되며 커서 위쪽 항목이 늘거나 줄어도 커서가 같은 항목(경로)에 머물게 한다.
    // 인덱스를 그대로 두면 감시 이벤트 등으로 행이 밀릴 때 커서가 이웃 항목으로 튄다.
    let cursorIndex = resolveCursorIndex(tab, sortedFiles);
    let cursorEntry = tab.cursorEntry;
    if (tab.pendingCursorName) {
      const idx = sortedFiles.findIndex(
        (file) => file.name === tab.pendingCursorName
      );
      if (idx !== -1) {
        cursorIndex = idx;
        cursorEntry = undefined;
      }
    }

    return {
      ...tab,
      files: sortedFiles,
      cursorIndex,
      cursorEntry,
      pendingCursorName: null,
    };
  });

export const sortPanelByField = (
  panelState: PanelState,
  field: SortField
): PanelState =>
  updateActiveTab(panelState, (tab) => {
    // 같은 필드를 다시 누르면 방향을 뒤집고, 다른 필드면 오름차순부터 시작한다.
    const sortDirection =
      tab.sortField === field && tab.sortDirection === "asc" ? "desc" : "asc";

    return {
      ...tab,
      sortField: field,
      sortDirection,
      files: sortEntries(tab.files, field, sortDirection),
      cursorIndex: 0,
      cursorEntry: undefined,
    };
  });

export const updateEntrySizeAcrossPanels = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  path: string,
  size: number,
  status: DirectorySizeStatus = "exact"
) => {
  const normalizedPath = normalizePathKey(path);

  return {
    normalizedPath,
    leftPanel: updatePanelEntrySize(leftPanel, normalizedPath, size, status),
    rightPanel: updatePanelEntrySize(rightPanel, normalizedPath, size, status),
  };
};

export const updateEntrySizeStatusAcrossPanels = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  path: string,
  status: DirectorySizeStatus
) => {
  const normalizedPath = normalizePathKey(path);

  return {
    normalizedPath,
    leftPanel: updatePanelEntrySizeStatus(leftPanel, normalizedPath, status),
    rightPanel: updatePanelEntrySizeStatus(rightPanel, normalizedPath, status),
  };
};

/** 경로의 모든 상위 폴더를 가까운 순으로 정규화해 모은다. */
export const collectAncestorPaths = (path: string) => {
  const ancestors: string[] = [];
  let current = path;
  let parent = getPathDirectoryName(current);
  while (parent && parent !== current) {
    ancestors.push(normalizePathKey(parent));
    current = parent;
    parent = getPathDirectoryName(current);
  }

  return ancestors;
};

// 빌드·캐시·에이전트 로그처럼 변경이 잦아 폴더 크기 재계산을 계속 유발하는 디렉터리 이름
const NOISY_SIZE_PATH_COMPONENTS = new Set([
  ".cache",
  ".claude",
  "node_modules",
  "target",
]);

const splitPathComponents = (path: string) =>
  path.replace(/\\/g, "/").split("/").filter(Boolean);

/**
 * 파일 감시 이벤트로 stale 처리할 경로를 모은다.
 * 노이즈 디렉터리(또는 그 하위)에서 발생한 변경은, 그 디렉터리와 상위 조상의 크기에는 반영하지 않는다.
 * 노이즈 디렉터리 안쪽의 하위 경로는 그대로 유지한다.
 */
export const collectNoiseFilteredSizeStalePaths = (paths: string[]) => {
  const result = new Set<string>();

  for (const path of paths) {
    if (!path) continue;

    const components = splitPathComponents(path);
    const noisyIndex = components.findIndex((component) =>
      NOISY_SIZE_PATH_COMPONENTS.has(component.toLowerCase())
    );

    for (const candidate of collectEntrySizeInvalidationPaths([path])) {
      if (
        noisyIndex !== -1 &&
        splitPathComponents(candidate).length <= noisyIndex + 1
      ) {
        continue;
      }

      result.add(candidate);
    }
  }

  return Array.from(result);
};

// 하위 항목이 바뀌면 상위 폴더들의 크기도 달라지므로 자신과 모든 조상을 무효화 대상으로 본다.
export const collectEntrySizeInvalidationPaths = (paths: string[]) => {
  const pathsToInvalidate = new Set<string>();

  for (const path of paths) {
    if (!path) continue;
    const normalizedPath = normalizePathKey(path);
    pathsToInvalidate.add(normalizedPath);

    let current = path;
    let parent = getPathDirectoryName(current);
    while (parent && parent !== current) {
      pathsToInvalidate.add(normalizePathKey(parent));
      current = parent;
      parent = getPathDirectoryName(current);
    }
  }

  return Array.from(pathsToInvalidate);
};

/** 경로와 조상의 크기 캐시·표시값을 지운다. 바뀐 게 없으면 null을 돌려줘 호출자가 상태 갱신을 건너뛰게 한다. */
export const invalidateEntrySizesAcrossPanels = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  sizeCache: Record<string, number>,
  sizeStatusCache: Record<string, DirectorySizeStatus>,
  paths: string[]
) => {
  const pathsToInvalidate = new Set(collectEntrySizeInvalidationPaths(paths));

  if (pathsToInvalidate.size === 0) {
    return null;
  }

  let changedSizeCache = false;
  let changedSizeStatusCache = false;
  const nextSizeCache = { ...sizeCache };
  const nextSizeStatusCache = { ...sizeStatusCache };

  for (const path of pathsToInvalidate) {
    if (nextSizeCache[path] !== undefined) {
      delete nextSizeCache[path];
      changedSizeCache = true;
    }

    if (nextSizeStatusCache[path] !== undefined) {
      delete nextSizeStatusCache[path];
      changedSizeStatusCache = true;
    }
  }

  const removeSizesFromPanel = (panelState: PanelState): PanelState => {
    let panelChanged = false;
    const tabs = panelState.tabs.map((tab) => {
      let tabChanged = false;
      const files = tab.files.map((entry) => {
        if (
          entry.kind === "directory" &&
          pathsToInvalidate.has(normalizePathKey(entry.path)) &&
          (entry.size !== undefined || entry.sizeStatus !== undefined)
        ) {
          tabChanged = true;
          panelChanged = true;
          return { ...entry, size: undefined, sizeStatus: undefined };
        }

        return entry;
      });

      if (!tabChanged) {
        return tab;
      }

      // 크기순 정렬 중이면 값이 사라진 항목의 순서가 바뀌므로 다시 정렬한다.
      if (tab.sortField === "size") {
        const sortedFiles = sortEntries(files, tab.sortField, tab.sortDirection);
        const cursorIndex = preserveCursorIndex(tab.files, tab.cursorIndex, sortedFiles);

        return {
          ...tab,
          files: sortedFiles,
          cursorIndex,
        };
      }

      return { ...tab, files };
    });

    return panelChanged
      ? syncPanelWithActiveTab({ ...panelState, tabs })
      : panelState;
  };

  const nextLeftPanel = removeSizesFromPanel(leftPanel);
  const nextRightPanel = removeSizesFromPanel(rightPanel);

  if (
    !changedSizeCache &&
    !changedSizeStatusCache &&
    nextLeftPanel === leftPanel &&
    nextRightPanel === rightPanel
  ) {
    return null;
  }

  return {
    ...(changedSizeCache ? { sizeCache: nextSizeCache } : {}),
    ...(changedSizeStatusCache
      ? { sizeStatusCache: nextSizeStatusCache }
      : {}),
    leftPanel: nextLeftPanel,
    rightPanel: nextRightPanel,
  };
};
