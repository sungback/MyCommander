// 전역 키보드 단축키 처리. 입력창 포커스·열린 대화상자·경고 상태에 따라 패널 단축키를 걸러 낸다.
import { useClipboardStore } from "../store/clipboardStore";
import { useDialogStore, type DialogType } from "../store/dialogStore";
import { useFavoriteStore } from "../store/favoriteStore";
import { usePanelStore } from "../store/panelStore";
import { useUiStore } from "../store/uiStore";
import { useTransferSpaceWarningStore } from "../store/transferSpaceWarningStore";
import type { DirectorySizeStatus, FileEntry, PanelId, ViewMode } from "../types/file";
import { findFileEntryByPath } from "../components/panel/fileEntryElement";
import type { DirectorySizeScanResult } from "./tauriCommands/fileCommands";
import { showTransientStatusMessage, type useAppCommands } from "./useAppCommands";
import { calculatePanelDirectories } from "./calculatePanelDirectories";
import type { UpdateEntrySizeHandler } from "./manualDirectorySizeScan";
import { getCursorEntry } from "../store/cursorEntry";

export type { DirectorySizeCalculationResult } from "./calculatePanelDirectories";

type AppCommands = ReturnType<typeof useAppCommands>;

export interface KeyboardHandlerDependencies
  extends Pick<
    AppCommands,
    | "closeApp"
    | "copyCurrentPath"
    | "copyToClipboard"
    | "cutToClipboard"
    | "normalizeSelectionToNfc"
    | "openCopy"
    | "openDelete"
    | "openPermanentDelete"
    | "openDialog"
    | "openCommandPalette"
    | "openEditor"
    | "openMkdir"
    | "openMove"
    | "openNewFile"
    | "openPreview"
    | "openRename"
    | "openSearch"
    | "openSync"
    | "openWildcardSelect"
    | "invertSelection"
    | "runSelectionCommand"
    | "pasteFromClipboard"
    | "swapPanels"
    | "syncOtherPanelToCurrentPath"
  > {
  // 마지막 이름 변경·이동 되돌리기(Cmd/Ctrl+Z).
  undoLastFileOperation: () => Promise<void>;
  cancelDirSizeScan: (scanId: string) => Promise<void>;
  isMac: boolean;
  goBack: (panelId: PanelId) => void;
  goForward: (panelId: PanelId) => void;
  openInfoDialog: (target: { panelId: PanelId; path: string; entry?: FileEntry }) => void;
  scanDirSize: (path: string, scanId: string) => Promise<DirectorySizeScanResult>;
  setPanelViewMode: (panelId: PanelId, viewMode: ViewMode) => void;
  setEntrySizeStatus: (
    panelId: PanelId,
    path: string,
    status: DirectorySizeStatus
  ) => void;
  updateEntrySize: UpdateEntrySizeHandler;
  updateEntrySizeEstimate: (
    panelId: PanelId,
    path: string,
    size: number,
    status: Extract<DirectorySizeStatus, "estimated" | "partial">
  ) => void;
  updateEntrySizeProgress: (panelId: PanelId, path: string, size: number) => void;
}

// 입력창에 포커스가 있으면 복사/붙여넣기 등 텍스트 편집 기본 동작을 가로채지 않기 위한 검사.
const isInputFocused = () => document.activeElement?.tagName === "INPUT";

// 되돌리기는 텍스트 편집의 Undo와 겹치므로 textarea·contenteditable까지 포함해 검사한다.
const isTextEditingFocused = () => {
  const element = document.activeElement;
  return (
    isInputFocused() ||
    element?.tagName === "TEXTAREA" ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
};

// 이벤트 시점의 최신 스토어 상태를 읽는다(핸들러가 오래 살아 있어 클로저로 캡처하면 낡은 값이 된다).
const getActivePanelSnapshot = () => {
  const state = usePanelStore.getState();
  const activePanel = state.activePanel;
  const panel = activePanel === "left" ? state.leftPanel : state.rightPanel;
  return { activePanel, panel, state };
};

// 대화상자가 열려 있으면 이후 단축키를 모두 막고(true), Escape일 때만 닫는다.
const closeOpenDialog = (event: KeyboardEvent, openDialog: DialogType) => {
  if (openDialog === null) {
    return false;
  }

  // 대화상자가 이미 처리한(닫기를 막았거나 직접 닫은) Escape는 다시 닫지 않는다.
  if (event.key === "Escape" && !event.defaultPrevented) {
    event.preventDefault();
    useDialogStore.getState().closeDialog();
  }

  return true;
};

// Escape는 클립보드가 비어 있어도 처리된 것으로 돌려줘 이후 단축키로 넘어가지 않게 한다.
const clearClipboardOnEscape = (event: KeyboardEvent) => {
  if (event.key !== "Escape") {
    return false;
  }

  const clipState = useClipboardStore.getState().clipboard;
  if (!clipState) {
    return true;
  }

  event.preventDefault();
  useClipboardStore.getState().clearClipboard();
  showTransientStatusMessage("클립보드 초기화됨");
  return true;
};

// F 키 단축키. 반환값은 처리 여부이지만 호출부(createKeyboardHandler)는 이 값을 쓰지 않고 이어서 수정키 단축키도 검사한다.
const handleFunctionShortcut = (
  event: KeyboardEvent,
  commands: Pick<
    KeyboardHandlerDependencies,
    | "openCopy"
    | "openDelete"
    | "openPermanentDelete"
    | "openEditor"
    | "openMkdir"
    | "openMove"
    | "openNewFile"
    | "openPreview"
    | "openRename"
    | "openSearch"
    | "openSync"
  >
) => {
  switch (event.key) {
    case "F2":
      // 수정키가 붙은 F2(Cmd/Ctrl+F2 = 상세 보기)는 여기서 처리하지 않는다.
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isInputFocused()) {
        return false;
      }
      event.preventDefault();
      commands.openRename();
      return true;
    case "F3":
      event.preventDefault();
      commands.openPreview();
      return true;
    case "F4":
      if (!event.altKey) {
        event.preventDefault();
        if (event.shiftKey) {
          commands.openNewFile();
        } else {
          void commands.openEditor();
        }
        return true;
      }
      return false;
    case "F5":
      event.preventDefault();
      commands.openCopy();
      return true;
    case "F6":
      event.preventDefault();
      commands.openMove();
      return true;
    case "F7":
      event.preventDefault();
      if (event.altKey) {
        commands.openSearch();
      } else {
        commands.openMkdir();
      }
      return true;
    // F8/Delete는 휴지통 이동 삭제, Shift+F8만 영구 삭제로 구분한다.
    case "F8":
    case "Delete":
      if (!isInputFocused()) {
        event.preventDefault();
        if (event.key === "F8" && event.shiftKey) {
          commands.openPermanentDelete();
        } else {
          commands.openDelete();
        }
      }
      return true;
    case "F11":
      event.preventDefault();
      commands.openSync();
      return true;
    default:
      return false;
  }
};

// Ctrl/Cmd 조합 단축키. 키 위치(event.code)로 비교해 한글 등 입력 언어와 무관하게 동작한다.
const handleModifiedShortcut = (
  event: KeyboardEvent,
  deps: KeyboardHandlerDependencies
) => {
  const hasCommandModifier = event.ctrlKey || event.metaKey;

  if (hasCommandModifier && event.code === "KeyF") {
    event.preventDefault();
    deps.openSearch();
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyP") {
    event.preventDefault();
    deps.openCommandPalette();
    return true;
  }

  if (hasCommandModifier && event.key === "F1") {
    event.preventDefault();
    const state = usePanelStore.getState();
    deps.setPanelViewMode(state.activePanel, "brief");
    return true;
  }

  if (hasCommandModifier && event.key === "F2") {
    event.preventDefault();
    const state = usePanelStore.getState();
    deps.setPanelViewMode(state.activePanel, "detailed");
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && !event.altKey && event.code === "KeyZ") {
    if (!isTextEditingFocused()) {
      event.preventDefault();
      void deps.undoLastFileOperation();
    }
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && event.code === "KeyC") {
    if (!isInputFocused()) {
      event.preventDefault();
      void deps.copyToClipboard();
    }
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && event.code === "KeyX") {
    if (!isInputFocused()) {
      event.preventDefault();
      void deps.cutToClipboard();
    }
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && event.code === "KeyV") {
    if (!isInputFocused()) {
      event.preventDefault();
      deps.pasteFromClipboard();
    }
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyC") {
    if (!isInputFocused()) {
      event.preventDefault();
      void deps.copyCurrentPath();
    }
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyG") {
    event.preventDefault();
    useUiStore.getState().openPathInput(usePanelStore.getState().activePanel);
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyM") {
    event.preventDefault();
    deps.syncOtherPanelToCurrentPath();
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyS") {
    if (!isInputFocused()) {
      event.preventDefault();
      deps.openWildcardSelect("select");
    }
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyD") {
    if (!isInputFocused()) {
      event.preventDefault();
      deps.openWildcardSelect("unselect");
    }
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyI") {
    if (!isInputFocused()) {
      event.preventDefault();
      deps.invertSelection();
    }
    return true;
  }

  if (hasCommandModifier && event.shiftKey && event.code === "KeyN") {
    if (!isInputFocused()) {
      event.preventDefault();
      void deps.normalizeSelectionToNfc();
    }
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && event.code === "KeyU") {
    event.preventDefault();
    deps.swapPanels();
    return true;
  }

  if (hasCommandModifier && !event.shiftKey && event.code === "KeyD") {
    if (!isInputFocused()) {
      event.preventDefault();
      const { panel } = getActivePanelSnapshot();
      useFavoriteStore.getState().addFavorite(panel.currentPath);
    }
    return true;
  }

  if (hasCommandModifier && event.code === "KeyI") {
    const { activePanel, panel } = getActivePanelSnapshot();
    const selectedPaths = Array.from(panel.selectedItems);

    // Command Palette의 정보 명령과 같은 기준: 선택 항목이 하나면 그 항목, 없으면 커서 항목.
    if (selectedPaths.length > 1) {
      event.preventDefault();
      showTransientStatusMessage("정보는 항목 하나를 선택했을 때만 볼 수 있습니다");
      return true;
    }

    if (selectedPaths.length === 1) {
      const selectedPath = selectedPaths[0];
      // 펼친 하위 항목은 panel.files에 없으므로 화면 DOM에서 찾는다.
      const entry =
        panel.files.find(
          (file) => file.path.normalize("NFC") === selectedPath.normalize("NFC")
        ) ?? findFileEntryByPath(selectedPath);
      if (entry && entry.name !== "..") {
        event.preventDefault();
        deps.openInfoDialog({ panelId: activePanel, path: entry.path, entry });
      }
      return true;
    }

    const current = getCursorEntry(panel);
    if (current && current.name !== "..") {
      event.preventDefault();
      deps.openInfoDialog({ panelId: activePanel, path: current.path, entry: current });
    }
    return true;
  }

  if (hasCommandModifier && event.code === "KeyL") {
    event.preventDefault();
    // 양쪽 패널 폴더 크기를 함께 계산한다.
    const state = usePanelStore.getState();
    void Promise.all([
      calculatePanelDirectories({
        cancelDirSizeScan: deps.cancelDirSizeScan,
        panelId: "left",
        panel: state.leftPanel,
        scanDirSize: deps.scanDirSize,
        setEntrySizeStatus: deps.setEntrySizeStatus,
        updateEntrySize: deps.updateEntrySize,
        updateEntrySizeEstimate: deps.updateEntrySizeEstimate,
        updateEntrySizeProgress: deps.updateEntrySizeProgress,
      }),
      calculatePanelDirectories({
        cancelDirSizeScan: deps.cancelDirSizeScan,
        panelId: "right",
        panel: state.rightPanel,
        scanDirSize: deps.scanDirSize,
        setEntrySizeStatus: deps.setEntrySizeStatus,
        updateEntrySize: deps.updateEntrySize,
        updateEntrySizeEstimate: deps.updateEntrySizeEstimate,
        updateEntrySizeProgress: deps.updateEntrySizeProgress,
      }),
    ]);
    return true;
  }

  return false;
};

const handleNavigationShortcut = (
  event: KeyboardEvent,
  deps: Pick<KeyboardHandlerDependencies, "goBack" | "goForward">
) => {
  if (event.altKey && event.key === "ArrowLeft") {
    event.preventDefault();
    deps.goBack(usePanelStore.getState().activePanel);
    return true;
  }

  if (event.altKey && event.key === "ArrowRight") {
    event.preventDefault();
    deps.goForward(usePanelStore.getState().activePanel);
    return true;
  }

  return false;
};

// 숫자패드 선택 단축키(+ 선택, - 해제, * 반전, / 선택 복원, Alt+ + 같은 확장자 선택).
const handleNumpadShortcut = (
  event: KeyboardEvent,
  deps: Pick<
    KeyboardHandlerDependencies,
    "openWildcardSelect" | "invertSelection" | "runSelectionCommand"
  >
) => {
  if (isInputFocused()) {
    return false;
  }

  if (event.altKey && event.code === "NumpadAdd") {
    event.preventDefault();
    void deps.runSelectionCommand("select-same-extension");
    return true;
  }

  if (event.code === "NumpadDivide") {
    event.preventDefault();
    void deps.runSelectionCommand("restore-selection");
    return true;
  }

  if (event.code === "NumpadAdd") {
    event.preventDefault();
    deps.openWildcardSelect("select");
    return true;
  }

  if (event.code === "NumpadSubtract") {
    event.preventDefault();
    deps.openWildcardSelect("unselect");
    return true;
  }

  if (event.code === "NumpadMultiply") {
    event.preventDefault();
    deps.invertSelection();
    return true;
  }

  return false;
};

/** 앱 전역 keydown 핸들러를 만든다. 아래 검사 순서(종료 -> 경고 -> 대화상자 -> Escape -> 숫자패드 -> F키/수정키 -> 이동)가 우선순위다. */
export const createKeyboardHandler =
  (deps: KeyboardHandlerDependencies) => (event: KeyboardEvent) => {
    const isCloseShortcut =
      (deps.isMac && event.metaKey && event.code === "KeyQ") ||
      (!deps.isMac && event.altKey && event.key === "F4");

    if (isCloseShortcut) {
      event.preventDefault();
      void deps.closeApp();
      return;
    }

    // 경로 입력창은 복사·삭제 같은 패널 단축키 없이 글자 입력과 Enter·Esc를 직접 처리한다.
    if (event.target instanceof HTMLElement && event.target.dataset.pathInput !== undefined) {
      return;
    }

    // 공간 부족 경고는 dialogStore 밖에 있어 드래그로 열리면 openDialog가 null이다.
    // 열려 있는 동안 패널 단축키를 막는다(Escape는 경고 창이 직접 닫는다).
    if (useTransferSpaceWarningStore.getState().pending) {
      return;
    }

    if (closeOpenDialog(event, deps.openDialog)) {
      return;
    }

    if (clearClipboardOnEscape(event)) {
      return;
    }

    if (handleNumpadShortcut(event, deps)) {
      return;
    }

    handleFunctionShortcut(event, deps);
    if (handleModifiedShortcut(event, deps)) {
      return;
    }

    handleNavigationShortcut(event, deps);
  };
