// 패널·탭 상태를 만들고 갱신하는 순수 도우미. 모든 함수는 새 객체를 돌려주며 변경이 없으면 기존 객체를 그대로 유지한다.
import {
  DirectorySizeStatus,
  FileEntry,
  PanelId,
  PanelState,
  PanelTabState,
  SortField,
} from "../types/file";
import { ThemePreference } from "../types/theme";
import { coalescePanelPath, stripWindowsExtendedPathPrefix } from "./path";
import {
  createTabId,
  PersistedPanelData,
  writePersistedPanelState,
} from "../store/persistence";

/** ".." 항목을 맨 위에 두고 폴더를 파일보다 앞에 둔 채 정렬한다. 이름순은 대소문자를 구분하지 않는다. */
export const sortEntries = (
  entries: FileEntry[],
  field: SortField,
  direction: "asc" | "desc"
): FileEntry[] => {
  const dirs = entries.filter((e) => e.kind === "directory");
  const files = entries.filter((e) => e.kind !== "directory");

  const compare = (a: string | number, b: string | number) => {
    if (a === b) return 0;
    const res = a < b ? -1 : 1;
    return direction === "asc" ? res : -res;
  };

  const sortFn = (a: FileEntry, b: FileEntry) => {
    if (a.name === "..") return -1;
    if (b.name === "..") return 1;

    switch (field) {
      case "size":
        return compare(a.size || 0, b.size || 0);
      case "date":
        return compare(a.lastModified || 0, b.lastModified || 0);
      case "name":
      default:
        return compare(a.name.toLowerCase(), b.name.toLowerCase());
    }
  };

  return [...dirs.sort(sortFn), ...files.sort(sortFn)];
};

/** 목록이 바뀌어도 커서가 같은 경로의 항목에 머물게 한다. 항목이 사라졌으면 같은 인덱스 근처로 보정한다. */
export const preserveCursorIndex = (
  currentFiles: FileEntry[],
  currentCursorIndex: number,
  sortedFiles: FileEntry[]
): number => {
  const currentCursorEntry = currentFiles[currentCursorIndex];
  if (!currentCursorEntry) {
    return Math.min(currentCursorIndex, Math.max(0, sortedFiles.length - 1));
  }

  const foundIndex = sortedFiles.findIndex(
    (entry) => entry.path === currentCursorEntry.path
  );

  return foundIndex !== -1
    ? foundIndex
    : Math.min(currentCursorIndex, Math.max(0, sortedFiles.length - 1));
};

/** 플랫폼별 기본 시작 경로. Windows는 좌 C:\, 우 D:\로 나누고 그 외에는 루트 "/"다. */
export const getDefaultPathForPanel = (id: PanelId) => {
  if (typeof navigator !== "undefined" && navigator.platform.toUpperCase().includes("MAC")) {
    return "/";
  }

  if (typeof navigator !== "undefined" && navigator.platform.toUpperCase().includes("WIN")) {
    return id === "left" ? "C:\\" : "D:\\";
  }

  return "/";
};

export const defaultTabState = (currentPath: string): PanelTabState => ({
  id: createTabId(),
  currentPath,
  resolvedPath: currentPath,
  history: [],
  historyIndex: -1,
  files: [],
  selectedItems: new Set(),
  cursorIndex: 0,
  sortField: "name",
  sortDirection: "asc",
  lastUpdated: Date.now(),
  pendingCursorName: null,
  expandedChildrenVersion: 0,
});

/** 탭을 복제한다. 경로·정렬은 이어받고 선택·커서는 초기화한다. */
export const cloneTabState = (tab: PanelTabState): PanelTabState => ({
  ...tab,
  id: createTabId(),
  files: [...tab.files],
  selectedItems: new Set(),
  cursorIndex: 0,
  cursorEntry: undefined,
  lastUpdated: Date.now(),
  expandedChildrenVersion: 0,
});

/**
 * 패널 최상위의 경로·목록·커서 같은 필드를 활성 탭 값으로 맞춘다.
 * 탭이 진짜 기준이고 최상위 필드는 그 복사본이므로, 탭을 바꾼 뒤에는 반드시 호출한다.
 */
export const syncPanelWithActiveTab = (panelState: PanelState): PanelState => {
  const fallbackTab = defaultTabState(getDefaultPathForPanel(panelState.id));
  const tabs = panelState.tabs.length > 0 ? panelState.tabs : [fallbackTab];
  const activeTab =
    tabs.find((tab) => tab.id === panelState.activeTabId) ??
    tabs[0] ??
    fallbackTab;

  return {
    ...panelState,
    activeTabId: activeTab.id,
    tabs,
    currentPath: activeTab.currentPath,
    resolvedPath: coalescePanelPath(activeTab.resolvedPath, activeTab.currentPath),
    history: activeTab.history,
    historyIndex: activeTab.historyIndex,
    files: activeTab.files,
    selectedItems: activeTab.selectedItems,
    cursorIndex: activeTab.cursorIndex,
    cursorEntry: activeTab.cursorEntry,
    sortField: activeTab.sortField,
    sortDirection: activeTab.sortDirection,
    lastUpdated: activeTab.lastUpdated,
    pendingCursorName: activeTab.pendingCursorName,
  };
};

export const defaultPanelState = (id: PanelId, currentPath?: string): PanelState => {
  const initialTab = defaultTabState(currentPath ?? getDefaultPathForPanel(id));

  return syncPanelWithActiveTab({
    id,
    tabs: [initialTab],
    activeTabId: initialTab.id,
    currentPath: initialTab.currentPath,
    history: initialTab.history,
    historyIndex: initialTab.historyIndex,
    files: initialTab.files,
    selectedItems: initialTab.selectedItems,
    cursorIndex: initialTab.cursorIndex,
    sortField: initialTab.sortField,
    sortDirection: initialTab.sortDirection,
    lastUpdated: initialTab.lastUpdated,
    pendingCursorName: null,
  });
};

/** 저장된 패널 데이터로 패널을 복원한다. 파일 목록은 저장하지 않으므로 빈 상태로 시작하고 이후 다시 읽는다. */
export const restorePersistedPanelState = (
  id: PanelId,
  persistedPanel?: PersistedPanelData,
  fallbackPath?: string
): PanelState => {
  if (!persistedPanel || persistedPanel.tabs.length === 0) {
    return defaultPanelState(id, fallbackPath);
  }

  const tabs: PanelTabState[] = persistedPanel.tabs.map((tab) => ({
    id: tab.id,
    currentPath: tab.currentPath,
    resolvedPath: tab.currentPath,
    history: [...tab.history],
    historyIndex: tab.historyIndex,
    files: [],
    selectedItems: new Set<string>(),
    cursorIndex: 0,
    sortField: tab.sortField,
    sortDirection: tab.sortDirection,
    lastUpdated: Date.now(),
    pendingCursorName: null,
    expandedChildrenVersion: 0,
  }));

  const activeTabId = tabs.some((tab) => tab.id === persistedPanel.activeTabId)
    ? persistedPanel.activeTabId ?? tabs[0].id
    : tabs[0].id;

  return syncPanelWithActiveTab({
    id,
    tabs,
    activeTabId,
    currentPath: tabs[0].currentPath,
    resolvedPath: coalescePanelPath(tabs[0].resolvedPath, tabs[0].currentPath),
    history: tabs[0].history,
    historyIndex: tabs[0].historyIndex,
    files: tabs[0].files,
    selectedItems: tabs[0].selectedItems,
    cursorIndex: tabs[0].cursorIndex,
    sortField: tabs[0].sortField,
    sortDirection: tabs[0].sortDirection,
    lastUpdated: tabs[0].lastUpdated,
    pendingCursorName: null,
  });
};

// 크기 캐시·경로 매칭의 키. 한글 NFC/NFD 차이로 같은 폴더가 다른 키가 되지 않게 한다.
export const normalizePathKey = (path: string) => path.normalize("NFC");

/** 폴더 항목에 캐시된 크기를 입힌다. 상태 캐시가 없고 크기만 있으면 "exact"로 간주한다. */
export const applyCachedSizes = (
  entries: FileEntry[],
  sizeCache: Record<string, number>,
  sizeStatusCache: Record<string, DirectorySizeStatus> = {}
): FileEntry[] =>
  entries.map((entry) => {
    if (entry.kind !== "directory" || entry.name === "..") {
      return entry;
    }

    const normalizedPath = normalizePathKey(entry.path);
    const cachedSize = sizeCache[normalizedPath];
    const cachedStatus = sizeStatusCache[normalizedPath];

    if (cachedSize === undefined && cachedStatus === undefined) {
      return entry;
    }

    return {
      ...entry,
      ...(cachedSize === undefined ? {} : { size: cachedSize }),
      ...(cachedStatus === undefined
        ? cachedSize === undefined
          ? {}
          : { sizeStatus: "exact" as const }
        : { sizeStatus: cachedStatus }),
    };
  });

export const updateTab = (
  panelState: PanelState,
  tabId: string,
  updater: (tab: PanelTabState) => PanelTabState
): PanelState => {
  const tabs = panelState.tabs.map((tab) => (tab.id === tabId ? updater(tab) : tab));
  return syncPanelWithActiveTab({ ...panelState, tabs });
};

export const updateActiveTab = (
  panelState: PanelState,
  updater: (tab: PanelTabState) => PanelTabState
): PanelState => updateTab(panelState, panelState.activeTabId, updater);

export const updatePanelEntrySize = (
  panelState: PanelState,
  normalizedPath: string,
  size: number,
  status: DirectorySizeStatus = "exact"
): PanelState => {
  let changed = false;

  const tabs = panelState.tabs.map((tab) => {
    let tabChanged = false;
    const files = tab.files.map((entry) => {
      if (normalizePathKey(entry.path) === normalizedPath) {
        if (entry.size === size && entry.sizeStatus === status) {
          return entry;
        }

        tabChanged = true;
        changed = true;
        return { ...entry, size, sizeStatus: status };
      }

      return entry;
    });

    if (!tabChanged) {
      return tab;
    }

    // 계산 중에는 값이 계속 바뀌므로 재정렬하지 않는다. 그러면 행이 계속 튄다.
    if (tab.sortField === "size" && status !== "calculating") {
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

  return changed ? syncPanelWithActiveTab({ ...panelState, tabs }) : panelState;
};

export const updatePanelEntrySizeStatus = (
  panelState: PanelState,
  normalizedPath: string,
  status: DirectorySizeStatus
): PanelState => {
  let changed = false;

  const tabs = panelState.tabs.map((tab) => {
    let tabChanged = false;
    const files = tab.files.map((entry) => {
      if (normalizePathKey(entry.path) === normalizedPath) {
        if (entry.sizeStatus === status) {
          return entry;
        }

        tabChanged = true;
        changed = true;
        return { ...entry, sizeStatus: status };
      }

      return entry;
    });

    return tabChanged ? { ...tab, files } : tab;
  });

  return changed ? syncPanelWithActiveTab({ ...panelState, tabs }) : panelState;
};

/** 현재 패널 상태를 localStorage에 저장한다. 접두어를 제거한 표시 경로로 저장하며 파일 목록·선택은 저장하지 않는다. */
export const persistVisiblePanelState = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  activePanel: PanelId,
  showHiddenFiles: boolean,
  themePreference: ThemePreference,
  panelViewModes: Record<PanelId, "brief" | "detailed">
) => {
  const serializePanel = (panel: PanelState): PersistedPanelData => ({
    activeTabId: panel.activeTabId,
    tabs: panel.tabs.map((tab) => ({
      id: tab.id,
      currentPath: stripWindowsExtendedPathPrefix(tab.currentPath),
      history: tab.history.map(stripWindowsExtendedPathPrefix),
      historyIndex: tab.historyIndex,
      sortField: tab.sortField,
      sortDirection: tab.sortDirection,
    })),
  });

  writePersistedPanelState({
    activePanel,
    leftPath: leftPanel.currentPath,
    rightPath: rightPanel.currentPath,
    leftPanel: serializePanel(leftPanel),
    rightPanel: serializePanel(rightPanel),
    showHiddenFiles,
    themePreference,
    leftViewMode: panelViewModes.left,
    rightViewMode: panelViewModes.right,
  });
};
