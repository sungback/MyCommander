// 패널 탭 추가·전환·닫기와 양쪽 패널 위치 교환을 하는 순수 함수 모음.
import type { PanelId, PanelState, ViewMode } from "../types/file";
import { coalescePanelPath } from "../utils/path";
import {
  cloneTabState,
  defaultTabState,
  syncPanelWithActiveTab,
  updateActiveTab,
} from "../utils/panelHelpers";

export type PanelViewModes = Record<PanelId, ViewMode>;
export type PanelStateKey = "leftPanel" | "rightPanel";

export const getPanelKey = (panel: PanelId): PanelStateKey =>
  panel === "left" ? "leftPanel" : "rightPanel";

/** 활성 탭을 복제해 새 탭으로 추가하고 활성화한다. */
export const addTabToPanel = (panelState: PanelState): PanelState => {
  const activeTab =
    panelState.tabs.find((tab) => tab.id === panelState.activeTabId) ??
    panelState.tabs[0];
  const nextTab = activeTab
    ? cloneTabState(activeTab)
    : defaultTabState(panelState.currentPath);

  return syncPanelWithActiveTab({
    ...panelState,
    tabs: [...panelState.tabs, nextTab],
    activeTabId: nextTab.id,
  });
};

export const activatePanelTab = (
  panelState: PanelState,
  tabId: string
): PanelState | null => {
  if (!panelState.tabs.some((tab) => tab.id === tabId)) {
    return null;
  }

  return syncPanelWithActiveTab({
    ...panelState,
    activeTabId: tabId,
  });
};

/** 탭을 닫는다. 마지막 탭이거나 없는 탭이면 null(변경 없음). */
export const closePanelTab = (
  panelState: PanelState,
  tabId: string
): PanelState | null => {
  if (panelState.tabs.length <= 1) {
    return null;
  }

  const tabIndex = panelState.tabs.findIndex((tab) => tab.id === tabId);
  if (tabIndex === -1) {
    return null;
  }

  const remainingTabs = panelState.tabs.filter((tab) => tab.id !== tabId);
  // 활성 탭을 닫으면 같은 위치의 다음 탭, 마지막이었다면 이전 탭으로 옮긴다.
  const nextActiveTabId =
    panelState.activeTabId === tabId
      ? (remainingTabs[tabIndex] ?? remainingTabs[tabIndex - 1]).id
      : panelState.activeTabId;

  return syncPanelWithActiveTab({
    ...panelState,
    tabs: remainingTabs,
    activeTabId: nextActiveTabId,
  });
};

/** 좌우 패널의 활성 탭 경로와 보기 모드를 서로 바꾼다. 같은 경로면 null. */
export const swapPanelLocations = (
  leftPanel: PanelState,
  rightPanel: PanelState,
  panelViewModes: PanelViewModes
) => {
  const leftPath = leftPanel.currentPath;
  const rightPath = rightPanel.currentPath;

  if (leftPath === rightPath) {
    return null;
  }

  const leftResolvedPath = coalescePanelPath(leftPanel.resolvedPath, leftPath);
  const rightResolvedPath = coalescePanelPath(rightPanel.resolvedPath, rightPath);
  const now = Date.now();

  return {
    leftPanel: updateActiveTab(leftPanel, (tab) => ({
      ...tab,
      currentPath: rightPath,
      resolvedPath: rightResolvedPath,
      cursorIndex: 0,
      cursorEntry: undefined,
      selectedItems: new Set<string>(),
      lastUpdated: now,
    })),
    rightPanel: updateActiveTab(rightPanel, (tab) => ({
      ...tab,
      currentPath: leftPath,
      resolvedPath: leftResolvedPath,
      cursorIndex: 0,
      cursorEntry: undefined,
      selectedItems: new Set<string>(),
      lastUpdated: now + 1,
    })),
    panelViewModes: {
      left: panelViewModes.right,
      right: panelViewModes.left,
    },
  };
};
