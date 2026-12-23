// 명령 팔레트가 쓰는 타입과, 명령 대상(선택/커서 항목)을 정하는 도우미. 항목 생성·검색 함수도 여기서 다시 내보낸다.
import { getCursorEntry } from "../../../store/cursorEntry";
import type { SelectionCommandId } from "../../../features/selectionCommands";
import type { FileEntry, PanelId, PanelState } from "../../../types/file";

/** 단일 항목을 대상으로 하는 명령의 대상. */
export interface CommandTarget {
  entry: FileEntry;
  panelId: PanelId;
  path: string;
}

export interface CommandPaletteItem {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  keywords: string[];
  disabledReason?: string;
  run: () => void | Promise<void>;
}

/** 팔레트에 나오는 자주 간·최근 폴더 항목. */
export interface CommandPaletteLocation {
  path: string;
  name: string;
  source: "frequent" | "recent";
  visitCount?: number;
}

/** 팔레트 항목이 호출하는 동작 모음. 실제 구현은 useCommandPaletteActions가 채운다. */
export interface CommandPaletteActions {
  calculateFolderSizes: () => void | Promise<void>;
  checkForUpdates: () => void | Promise<void>;
  closeApp: () => void | Promise<void>;
  copyCurrentPath: () => void | Promise<void>;
  copyToClipboard: () => void | Promise<void>;
  createZipFromSelection: () => void | Promise<void>;
  createDistributionZipFromSelection: () => void | Promise<void>;
  cutToClipboard: () => void | Promise<void>;
  extractZip: () => void | Promise<void>;
  openCopy: () => void;
  openDelete: () => void;
  openEditor: () => void | Promise<void>;
  openInfo: () => void;
  openAttributes: () => void;
  openFileCompare: () => void;
  openJobCenter: () => void;
  openLocation: (path: string) => void;
  openMkdir: () => void;
  openMove: () => void;
  openNewFile: () => void;
  openPreview: () => void;
  openRename: () => void;
  openSearch: () => void;
  openPathInput: () => void;
  openSettings: () => void;
  openSync: () => void;
  openTerminal: () => void | Promise<void>;
  openWildcardSelect: (mode?: "select" | "unselect") => void;
  invertSelection: () => void;
  openChecksum: (mode: "generate" | "verify") => void;
  openDuplicateFinder: () => void;
  runSelectionCommand: (id: SelectionCommandId) => void | Promise<void>;
  pasteFromClipboard: () => void;
  swapPanels: () => void;
  syncOtherPanel: () => void;
  toggleHiddenFiles: () => void;
  undoLastFileOperation: () => void | Promise<void>;
}

// 여러 항목 대상 명령용. 선택이 없으면 커서 항목을 쓰되 ".."는 제외한다.
export const getSelectedCommandPaths = (panel: PanelState): string[] => {
  const selectedPaths = Array.from(panel.selectedItems);
  if (selectedPaths.length > 0) {
    return selectedPaths;
  }

  const cursorEntry = getCursorEntry(panel);
  if (!cursorEntry || cursorEntry.name === "..") {
    return [];
  }

  return [cursorEntry.path];
};

// 정확히 하나만 대상일 때의 항목. 여러 개를 선택했거나 ".."이면 null이다. 선택 경로는 NFC로 정규화해 비교한다.
export const getPrimaryCommandTarget = (
  panel: PanelState,
  panelId: PanelId = panel.id
): CommandTarget | null => {
  const selectedPaths = Array.from(panel.selectedItems);

  if (selectedPaths.length > 1) {
    return null;
  }

  if (selectedPaths.length === 1) {
    const selectedPath = selectedPaths[0];
    const selectedEntry = panel.files.find(
      (entry) => entry.path.normalize("NFC") === selectedPath.normalize("NFC")
    );
    if (!selectedEntry || selectedEntry.name === "..") {
      return null;
    }
    return { entry: selectedEntry, panelId, path: selectedEntry.path };
  }

  const cursorEntry = getCursorEntry(panel);
  if (!cursorEntry || cursorEntry.name === "..") {
    return null;
  }

  return { entry: cursorEntry, panelId, path: cursorEntry.path };
};

export {
  buildCommandPaletteItems,
  getPanelCommandPath,
  getCommandSelectionLabel,
  type BuildCommandPaletteItemsArgs,
} from "./commandPaletteItems";

export {
  filterCommandPaletteItems,
  moveCommandPaletteSelection,
} from "./commandPaletteSearch";
