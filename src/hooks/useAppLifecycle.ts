// 앱 수명 주기 훅 모음: 네이티브 메뉴 이벤트 수신, 메뉴 상태 동기화, 자동 테마, 패널 포커스 전환.
import { DependencyList, useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { buildMultiRenameSession } from "../features/multiRename";
import { isSelectionCommandId, runSelectionCommand } from "../features/selectionCommands";
import { useDialogStore } from "../store/dialogStore";
import { showTransientToast } from "../store/toastStore";
import { usePanelStore } from "../store/panelStore";
import { useUpdateStore } from "../store/updateStore";
import { ViewMode } from "../types/file";
import { ThemePreference } from "../types/theme";
import {
  getNextThemeTransitionDelay,
  resolveTheme,
} from "../utils/appTheme";

type PanelId = "left" | "right";
type Unlisten = () => void;

interface PanelViewModeChangedPayload {
  panel: PanelId;
  viewMode: ViewMode;
}

interface AppCommandListenerOptions {
  openMultiRenameDialog: ReturnType<typeof useDialogStore.getState>["openMultiRenameDialog"];
  setOpenDialog: ReturnType<typeof useDialogStore.getState>["setOpenDialog"];
  syncOtherPanelToCurrentPath: () => void;
}

interface NativeMenuSyncFileSystem {
  setShowHiddenMenuChecked: (checked: boolean) => Promise<void>;
  setThemeMenuSelection: (themePreference: ThemePreference) => Promise<void>;
  setViewModeMenuSelection: (leftMode: ViewMode, rightMode: ViewMode) => Promise<void>;
}

const isThemePreference = (value: unknown): value is ThemePreference =>
  value === "auto" || value === "light" || value === "dark";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isPanelViewModeChangedPayload = (
  payload: unknown
): payload is PanelViewModeChangedPayload =>
  isRecord(payload) &&
  (payload.panel === "left" || payload.panel === "right") &&
  (payload.viewMode === "brief" || payload.viewMode === "detailed");

// 페이로드 없는 Tauri 이벤트 구독. 구독 등록이 비동기라 그 사이 언마운트되면 등록 직후 바로 해제한다.
const useTauriSignal = (
  eventName: string,
  handleEvent: () => void,
  dependencies: DependencyList
) => {
  useEffect(() => {
    let isMounted = true;
    let cleanup: Unlisten | undefined;

    void listen(eventName, () => {
      if (isMounted) {
        handleEvent();
      }
    }).then((unlisten) => {
      if (!isMounted) {
        unlisten();
        return;
      }

      cleanup = unlisten;
    });

    return () => {
      isMounted = false;
      cleanup?.();
    };
    // 다시 구독할 시점은 호출하는 쪽이 dependencies로 정한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
};

// useTauriSignal과 같은 구독 방식에 페이로드를 전달한다. 페이로드는 외부 입력이라 사용처에서 타입을 검사한다.
const useTauriEvent = <T,>(
  eventName: string,
  handlePayload: (payload: T) => void,
  dependencies: DependencyList
) => {
  useEffect(() => {
    let isMounted = true;
    let cleanup: Unlisten | undefined;

    void listen<T>(eventName, (event) => {
      if (isMounted) {
        handlePayload(event.payload);
      }
    }).then((unlisten) => {
      if (!isMounted) {
        unlisten();
        return;
      }

      cleanup = unlisten;
    });

    return () => {
      isMounted = false;
      cleanup?.();
    };
    // 다시 구독할 시점은 호출하는 쪽이 dependencies로 정한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
};

/** Tab으로 좌우 패널의 활성 상태를 바꾼다. */
export const usePanelFocusShortcut = (
  activePanelId: PanelId,
  setActivePanel: (panelId: PanelId) => void
) => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        event.preventDefault();
        const nextPanelId = activePanelId === "left" ? "right" : "left";
        setActivePanel(nextPanelId);

        // 필터 입력창 등에 포커스가 남지 않도록 새 활성 패널의 파일 목록으로 옮긴다.
        // 열린 대화상자의 포커스는 빼앗지 않는다.
        if (!document.querySelector('[role="dialog"]')) {
          document
            .querySelector<HTMLElement>(`[role="listbox"][data-panel-id="${nextPanelId}"]`)
            ?.focus({ preventScroll: true });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activePanelId, setActivePanel]);
};

/** 네이티브 메뉴에서 바꾼 숨김 파일·테마·보기 모드를 앱 상태에 반영한다. */
export const useNativePreferenceListeners = (
  setShowHiddenFiles: (showHiddenFiles: boolean) => void,
  setThemePreference: (themePreference: ThemePreference) => void,
  setPanelViewMode: (panelId: PanelId, viewMode: ViewMode) => void
) => {
  useTauriEvent<boolean>(
    "show-hidden-files-changed",
    (payload) => setShowHiddenFiles(Boolean(payload)),
    [setShowHiddenFiles]
  );

  useTauriEvent<ThemePreference>(
    "theme-preference-changed",
    (payload) => {
      if (isThemePreference(payload)) {
        setThemePreference(payload);
      }
    },
    [setThemePreference]
  );

  useTauriEvent<PanelViewModeChangedPayload>(
    "panel-view-mode-changed",
    (payload) => {
      if (isPanelViewModeChangedPayload(payload)) {
        setPanelViewMode(payload.panel, payload.viewMode);
      }
    },
    [setPanelViewMode]
  );
};

/** 네이티브 메뉴 항목이 보내는 *-requested 이벤트를 앱 동작(대화상자 열기, 선택 명령 등)에 연결한다. */
export const useAppCommandListeners = ({
  openMultiRenameDialog,
  setOpenDialog,
  syncOtherPanelToCurrentPath,
}: AppCommandListenerOptions) => {
  useTauriSignal("new-folder-requested", () => setOpenDialog("mkdir"), [setOpenDialog]);
  useTauriSignal("new-file-requested", () => setOpenDialog("newfile"), [setOpenDialog]);
  useTauriSignal("folder-sync-requested", () => setOpenDialog("sync"), [setOpenDialog]);
  useTauriSignal("settings-requested", () => setOpenDialog("settings"), [setOpenDialog]);
  useTauriSignal(
    "check-updates-requested",
    () => {
      void useUpdateStore.getState().checkForUpdates({ force: true });
    },
    []
  );
  useTauriSignal(
    "target-equals-source-requested",
    syncOtherPanelToCurrentPath,
    [syncOtherPanelToCurrentPath]
  );
  useTauriSignal("swap-panels-requested", () => usePanelStore.getState().swapPanels(), []);
  useTauriSignal(
    "select-by-pattern-requested",
    () => useDialogStore.getState().openWildcardDialog("select"),
    []
  );
  useTauriSignal(
    "unselect-by-pattern-requested",
    () => useDialogStore.getState().openWildcardDialog("unselect"),
    []
  );
  useTauriSignal(
    "invert-selection-requested",
    () => {
      const state = usePanelStore.getState();
      state.invertSelection(state.activePanel);
    },
    []
  );
  useTauriEvent<string>(
    "checksum-requested",
    (payload) => {
      if (payload === "generate" || payload === "verify") {
        useDialogStore.getState().openChecksumDialog(payload);
      }
    },
    []
  );
  useTauriEvent<string>(
    "selection-command-requested",
    (payload) => {
      if (isSelectionCommandId(payload)) {
        void runSelectionCommand(payload);
      }
    },
    []
  );
  useTauriSignal(
    "multi-rename-requested",
    () => {
      const state = usePanelStore.getState();
      const panelId = state.activePanel;
      const panel = panelId === "left" ? state.leftPanel : state.rightPanel;
      // 선택이 있는데 대상 항목이 비면 하위 폴더의 선택 항목만 선택한 경우이므로 안내 문구를 구분한다.
      const session = buildMultiRenameSession(panelId, panel);
      if (session.items.length === 0) {
        showTransientToast(
          panel.selectedItems.size > 0
            ? "현재 폴더의 선택 항목만 일괄 이름 바꾸기를 할 수 있습니다."
            : "이름을 바꿀 항목이 없습니다.",
          { tone: "error" }
        );
        return;
      }
      openMultiRenameDialog(session);
    },
    [openMultiRenameDialog]
  );
};

/** 앱 상태를 네이티브 메뉴의 체크 표시와 동기화한다(앱 -> 메뉴 방향). */
export const useNativeMenuStateSync = (
  fs: NativeMenuSyncFileSystem,
  showHiddenFiles: boolean,
  themePreference: ThemePreference,
  panelViewModes: Record<PanelId, ViewMode>
) => {
  useEffect(() => {
    void fs.setShowHiddenMenuChecked(showHiddenFiles);
  }, [fs, showHiddenFiles]);

  useEffect(() => {
    void fs.setThemeMenuSelection(themePreference);
  }, [fs, themePreference]);

  useEffect(() => {
    void fs.setViewModeMenuSelection(panelViewModes.left, panelViewModes.right);
  }, [fs, panelViewModes.left, panelViewModes.right]);
};

/** 테마를 적용한다. auto면 다음 전환 시각에 다시 적용하고, 창 포커스/가시성 복귀 때 즉시 다시 계산한다. */
export const useAutoTheme = (themePreference: ThemePreference) => {
  useEffect(() => {
    let timeoutId: number | undefined;

    const applyTheme = () => {
      const theme = resolveTheme(themePreference);
      document.documentElement.dataset.theme = theme;

      if (themePreference === "auto") {
        timeoutId = window.setTimeout(applyTheme, getNextThemeTransitionDelay(new Date()));
      }
    };

    const handleFocus = () => {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      applyTheme();
    };

    applyTheme();
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);

    return () => {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [themePreference]);
};
