// 패널 상태(탭·경로·정렬·보기 설정)를 localStorage에 저장하고 복원한다. 복원은 값을 검증해 깨진 저장값을 견딘다.
import { PanelId, SortDirection, SortField, ViewMode } from "../types/file";
import { ThemePreference } from "../types/theme";
import { stripWindowsExtendedPathPrefix } from "../utils/path";

export interface PersistedPanelState {
  activePanel?: PanelId;
  leftPath?: string;
  rightPath?: string;
  leftPanel?: PersistedPanelData;
  rightPanel?: PersistedPanelData;
  showHiddenFiles?: boolean;
  themePreference?: ThemePreference;
  viewMode?: ViewMode;
  leftViewMode?: ViewMode;
  rightViewMode?: ViewMode;
}

export interface PersistedPanelData {
  tabs: PersistedTabState[];
  activeTabId?: string;
}

export interface PersistedTabState {
  id: string;
  currentPath: string;
  history: string[];
  historyIndex: number;
  sortField: SortField;
  sortDirection: SortDirection;
}

const PANEL_STATE_STORAGE_KEY = "total-commander:panel-state";

/** 탭 ID를 만든다. 시간과 난수를 섞어 같은 순간에도 겹치지 않게 한다. */
export const createTabId = () => `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const isSortField = (value: unknown): value is SortField =>
  value === "name" || value === "ext" || value === "size" || value === "date";

const isSortDirection = (value: unknown): value is SortDirection =>
  value === "asc" || value === "desc";

/** 저장된 패널 상태를 읽는다. 항목마다 타입을 검증하고 잘못된 값은 기본값으로 대체하며, 읽기 실패 시 빈 상태를 돌려준다. */
export const readPersistedPanelState = (): PersistedPanelState => {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const rawState = window.localStorage.getItem(PANEL_STATE_STORAGE_KEY);
    if (!rawState) {
      return {};
    }

    const parsed = JSON.parse(rawState) as PersistedPanelState;

    const restoreTab = (tab: unknown): PersistedTabState | null => {
      if (!tab || typeof tab !== "object") {
        return null;
      }

      const currentPath = Reflect.get(tab, "currentPath");
      if (typeof currentPath !== "string" || currentPath.length === 0) {
        return null;
      }

      const historyValue = Reflect.get(tab, "history");
      const history = Array.isArray(historyValue)
        ? historyValue
            .filter((entry): entry is string => typeof entry === "string")
            // Windows 확장 경로 접두어(\\?\)는 표시용 경로에 남기지 않는다.
            .map(stripWindowsExtendedPathPrefix)
        : [];
      // 손상되거나 수동 편집된 저장값에 대비해 인덱스를 history 범위로 보정한다.
      const historyIndexValue = Reflect.get(tab, "historyIndex");
      const clampedHistoryIndex =
        typeof historyIndexValue === "number" && Number.isFinite(historyIndexValue)
          ? Math.min(Math.max(Math.trunc(historyIndexValue), -1), history.length - 1)
          : -1;
      const sortField = isSortField(Reflect.get(tab, "sortField"))
        ? (Reflect.get(tab, "sortField") as SortField)
        : "name";
      const sortDirection = isSortDirection(Reflect.get(tab, "sortDirection"))
        ? (Reflect.get(tab, "sortDirection") as SortDirection)
        : "asc";

      return {
        id:
          typeof Reflect.get(tab, "id") === "string" && Reflect.get(tab, "id")
            ? (Reflect.get(tab, "id") as string)
            : createTabId(),
        currentPath: stripWindowsExtendedPathPrefix(currentPath),
        history,
        historyIndex: clampedHistoryIndex,
        sortField,
        sortDirection,
      };
    };

    const restorePanel = (panel: unknown): PersistedPanelData | undefined => {
      if (!panel || typeof panel !== "object") {
        return undefined;
      }

      const tabsValue = Reflect.get(panel, "tabs");
      const tabs = Array.isArray(tabsValue)
        ? tabsValue
            .map((tab) => restoreTab(tab))
            .filter((tab): tab is PersistedTabState => tab !== null)
        : [];

      if (tabs.length === 0) {
        return undefined;
      }

      const activeTabId = Reflect.get(panel, "activeTabId");

      return {
        tabs,
        activeTabId: typeof activeTabId === "string" ? activeTabId : undefined,
      };
    };

    return {
      activePanel:
        parsed.activePanel === "left" || parsed.activePanel === "right"
          ? parsed.activePanel
          : undefined,
      leftPath:
        typeof parsed.leftPath === "string"
          ? stripWindowsExtendedPathPrefix(parsed.leftPath)
          : undefined,
      rightPath:
        typeof parsed.rightPath === "string"
          ? stripWindowsExtendedPathPrefix(parsed.rightPath)
          : undefined,
      leftPanel: restorePanel(parsed.leftPanel),
      rightPanel: restorePanel(parsed.rightPanel),
      showHiddenFiles:
        typeof parsed.showHiddenFiles === "boolean" ? parsed.showHiddenFiles : undefined,
      themePreference:
        parsed.themePreference === "auto" ||
        parsed.themePreference === "light" ||
        parsed.themePreference === "dark"
          ? parsed.themePreference
          : undefined,
      viewMode:
        parsed.viewMode === "brief" || parsed.viewMode === "detailed"
          ? parsed.viewMode
          : undefined,
      leftViewMode:
        parsed.leftViewMode === "brief" || parsed.leftViewMode === "detailed"
          ? parsed.leftViewMode
          : undefined,
      rightViewMode:
        parsed.rightViewMode === "brief" || parsed.rightViewMode === "detailed"
          ? parsed.rightViewMode
          : undefined,
    };
  } catch (error) {
    console.error("Failed to restore panel state:", error);
    return {};
  }
};

/** 패널 상태를 저장한다. 저장 실패는 앱 동작을 막지 않고 로그만 남긴다. */
export const writePersistedPanelState = (state: PersistedPanelState) => {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(PANEL_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("Failed to persist panel state:", error);
  }
};
