// 파일 작업·감시 이벤트 뒤 패널을 다시 읽게 하고 폴더 크기 캐시를 무효화·stale 처리하는 공통 진입점.
import { usePanelStore } from "./panelStore";
import type { PanelState, PanelTabState } from "../types/file";
import { syncPanelWithActiveTab } from "../utils/panelHelpers";
import {
  coalescePanelPath,
  getPathDirectoryName,
  isSameOrNestedPath,
  normalizePathForComparison,
} from "../utils/path";
import { resolveCursorIndex } from "./cursorEntry";

type PanelId = "left" | "right";
type PanelKey = `${PanelId}Panel`;
type PanelStoreSnapshot = ReturnType<typeof usePanelStore.getState>;

// 이유에 따라 크기 캐시 처리가 달라진다("filesystem-changed"만 stale 유지, 나머지는 즉시 무효화).
export type PanelRefreshReason =
  | "manual-refresh"
  | "file-operation"
  | "job-completed"
  | "delete-completed"
  | "filesystem-changed";

export interface RefreshPanelsForChangesOptions {
  reason: PanelRefreshReason;
  directories?: string[];
  entryPaths?: string[];
  // true면 entryPaths를 다시 읽기 전에 패널 목록·선택에서 먼저 제거한다(삭제 완료용).
  removeDeletedEntries?: boolean;
}

const PANEL_IDS: PanelId[] = ["left", "right"];

const getPanelKey = (panelId: PanelId): PanelKey =>
  panelId === "left" ? "leftPanel" : "rightPanel";

const getPanelState = (state: PanelStoreSnapshot, panelId: PanelId): PanelState =>
  panelId === "left" ? state.leftPanel : state.rightPanel;

const getNormalizedPanelPath = (path?: string | null) => {
  if (typeof path !== "string" || path.length === 0) {
    return null;
  }

  return normalizePathForComparison(path);
};

// 바뀐 탭이 없으면 같은 객체를 돌려줘 불필요한 리렌더를 막는다.
const updatePanelTabs = (
  panelState: PanelState,
  updater: (tab: PanelTabState) => PanelTabState
): PanelState => {
  let changed = false;

  const tabs = panelState.tabs.map((tab) => {
    const nextTab = updater(tab);
    if (nextTab !== tab) {
      changed = true;
    }
    return nextTab;
  });

  return changed ? syncPanelWithActiveTab({ ...panelState, tabs }) : panelState;
};

// 활성 탭뿐 아니라 양쪽 패널의 모든 탭에 적용한다. 같은 폴더를 보는 반대 패널·백그라운드 탭도 갱신해야 하기 때문이다.
const updateTabsAcrossPanels = (
  state: PanelStoreSnapshot,
  updater: (tab: PanelTabState) => PanelTabState
) => {
  let changed = false;
  const nextPanels = {} as Partial<Record<PanelKey, PanelState>>;

  for (const panelId of PANEL_IDS) {
    const panel = getPanelState(state, panelId);
    const nextPanel = updatePanelTabs(panel, updater);

    if (nextPanel !== panel) {
      nextPanels[getPanelKey(panelId)] = nextPanel;
      changed = true;
    }
  }

  if (changed) {
    usePanelStore.setState(nextPanels);
  }
};

// 외부 변경(파일 감시)은 값을 유지한 채 stale 처리하고, 앱 내부 작업 결과는 즉시 무효화한다.
const invalidateOrMarkStale = (
  state: ReturnType<typeof usePanelStore.getState>,
  paths: string[],
  reason: PanelRefreshReason
) => {
  if (reason === "filesystem-changed") {
    state.markEntrySizesStale(paths);
    return;
  }

  state.invalidateEntrySizes(paths);
};

const applyDirectoryRefresh = (directories: string[], reason: PanelRefreshReason) => {
  const normalizedDirectories = new Set(
    directories
      .filter((directory) => directory.length > 0)
      .map((directory) => normalizePathForComparison(directory))
  );

  if (normalizedDirectories.size === 0) {
    return;
  }

  invalidateOrMarkStale(usePanelStore.getState(), directories, reason);

  const now = Date.now();
  // 무효화한 크기를 되살리지 않도록 상태를 다시 읽는다.
  updateTabsAcrossPanels(usePanelStore.getState(), (tab) => {
    const tabPath = coalescePanelPath(tab.resolvedPath, tab.currentPath);
    const normalizedCurrentPath = getNormalizedPanelPath(tabPath);

    if (!normalizedCurrentPath) {
      return tab;
    }

    let nextLastUpdated = tab.lastUpdated;
    let nextExpandedChildrenVersion = tab.expandedChildrenVersion;

    if (normalizedDirectories.has(normalizedCurrentPath)) {
      nextLastUpdated = now;
    }

    const nestedPrefix = normalizedCurrentPath.endsWith("/")
      ? normalizedCurrentPath
      : `${normalizedCurrentPath}/`;
    // 하위 폴더가 바뀌면 확장된 하위 목록을 다시 읽도록 버전을 올린다. 패널 files에는 루트 항목만 있다.
    const hasNestedChange = [...normalizedDirectories].some((directory) =>
      directory.startsWith(nestedPrefix)
    );
    if (hasNestedChange) {
      nextExpandedChildrenVersion = (tab.expandedChildrenVersion ?? 0) + 1;
    }

    if (
      nextLastUpdated === tab.lastUpdated &&
      nextExpandedChildrenVersion === tab.expandedChildrenVersion
    ) {
      return tab;
    }

    return {
      ...tab,
      lastUpdated: nextLastUpdated,
      expandedChildrenVersion: nextExpandedChildrenVersion,
    };
  });
};

const applyEntryPathRefresh = (paths: string[], reason: PanelRefreshReason) => {
  const normalizedPaths = paths.filter((path) => path.length > 0);

  if (normalizedPaths.length === 0) {
    return;
  }

  invalidateOrMarkStale(usePanelStore.getState(), paths, reason);

  const now = Date.now();
  updateTabsAcrossPanels(usePanelStore.getState(), (tab) => {
    const tabPath = coalescePanelPath(tab.resolvedPath, tab.currentPath);

    let nextLastUpdated = tab.lastUpdated;
    let nextExpandedChildrenVersion = tab.expandedChildrenVersion;

    if (normalizedPaths.some((path) => isSameOrNestedPath(tabPath, path))) {
      nextLastUpdated = now;
    }

    const normalizedTabPath = normalizePathForComparison(tabPath);
    const nestedPrefix = normalizedTabPath.endsWith("/")
      ? normalizedTabPath
      : `${normalizedTabPath}/`;
    if (
      normalizedPaths.some((path) =>
        normalizePathForComparison(path).startsWith(nestedPrefix)
      )
    ) {
      nextExpandedChildrenVersion = (tab.expandedChildrenVersion ?? 0) + 1;
    }

    if (
      nextLastUpdated === tab.lastUpdated &&
      nextExpandedChildrenVersion === tab.expandedChildrenVersion
    ) {
      return tab;
    }

    return {
      ...tab,
      lastUpdated: nextLastUpdated,
      expandedChildrenVersion: nextExpandedChildrenVersion,
    };
  });
};

// 삭제된 항목을 부모 폴더를 보는 탭의 목록·선택에서 바로 제거해 재조회 전 깜빡임을 막는다.
const applyDeletedPathRemoval = (paths: string[]) => {
  const normalizedRemovedPaths = new Set(
    paths
      .filter((path) => path.length > 0)
      .map((path) => normalizePathForComparison(path))
  );
  const normalizedParentDirectories = new Set(
    paths
      .map((path) => getPathDirectoryName(path))
      .filter((directory) => directory.length > 0)
      .map((directory) => normalizePathForComparison(directory))
  );

  if (normalizedRemovedPaths.size === 0 || normalizedParentDirectories.size === 0) {
    return;
  }

  const state = usePanelStore.getState();
  updateTabsAcrossPanels(state, (tab) => {
    const normalizedCurrentPath = getNormalizedPanelPath(
      coalescePanelPath(tab.resolvedPath, tab.currentPath)
    );

    if (
      !normalizedCurrentPath ||
      !normalizedParentDirectories.has(normalizedCurrentPath)
    ) {
      return tab;
    }

    const nextFiles = tab.files.filter(
      (entry) => !normalizedRemovedPaths.has(normalizePathForComparison(entry.path))
    );
    const nextSelection = Array.from(tab.selectedItems).filter(
      (path) => !normalizedRemovedPaths.has(normalizePathForComparison(path))
    );

    if (
      nextFiles.length === tab.files.length &&
      nextSelection.length === tab.selectedItems.size
    ) {
      return tab;
    }

    return {
      ...tab,
      files: nextFiles,
      // 위쪽 항목이 지워져도 커서가 같은 항목(없어졌으면 다음 항목)에 남게 한다.
      cursorIndex: resolveCursorIndex(tab, nextFiles),
      selectedItems: new Set(nextSelection),
    };
  });
};

/** 변경된 폴더·항목 경로에 맞춰 열린 패널을 갱신한다. 삭제 제거 → 항목 갱신 → 폴더 갱신 순서로 실행한다. */
export const refreshPanelsForChanges = ({
  reason,
  directories = [],
  entryPaths = [],
  removeDeletedEntries = false,
}: RefreshPanelsForChangesOptions) => {
  if (removeDeletedEntries) {
    applyDeletedPathRemoval(entryPaths);
  }

  if (entryPaths.length > 0) {
    applyEntryPathRefresh(entryPaths, reason);
  }

  if (directories.length > 0) {
    applyDirectoryRefresh(directories, reason);
  }
};

export const refreshPanelsForDirectories = (
  directories: string[],
  reason: PanelRefreshReason = "manual-refresh"
) => {
  refreshPanelsForChanges({ reason, directories });
};

export const refreshPanelsForEntryPaths = (
  paths: string[],
  reason: PanelRefreshReason = "manual-refresh"
) => {
  refreshPanelsForChanges({ reason, entryPaths: paths });
};

export const removeDeletedPathsFromVisiblePanels = (paths: string[]) => {
  applyDeletedPathRemoval(paths);
};
