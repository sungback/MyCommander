// 복사·이동 대화상자가 쓰는 대상 파일 목록과 대상 경로 계산 도우미.
import { ClipboardState } from "../../store/clipboardStore";
import {
  DialogType,
  DragCopyRequest,
  isPasteCopyMoveDialogState,
} from "../../store/dialogStore";
import { PanelState } from "../../types/file";
import { getPanelAccessPath } from "../../utils/panelPath";
import { isAbsolutePath, joinPath } from "../../utils/path";
import { collapseNestedDirectoryPaths } from "../panel/drag/fileListDragRules";
import { getCursorEntry } from "../../store/cursorEntry";

export { getPanelAccessPath };

// 끝의 구분자를 떼고 마지막 경로 요소를 돌려준다(Windows·POSIX 구분자 모두 처리).
export const getPathBaseName = (path: string) => {
  const normalized = path.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : normalized;
};

export const getSelectedItemsText = (paths: string[]) => {
  if (paths.length === 0) return "0 files";
  if (paths.length === 1) return `"${getPathBaseName(paths[0])}"`;
  if (paths.length <= 3) {
    return paths.map((path) => `"${getPathBaseName(path)}"`).join(", ");
  }

  return `"${getPathBaseName(paths[0])}", "${getPathBaseName(paths[1])}" and ${
    paths.length - 2
  } more file(s)`;
};

// 드래그 복사의 대상 경로. 요청에 경로가 비어 있으면 대상 패널의 실제 접근 경로를 쓴다.
export const getDragCopyTargetPath = (
  dragCopyRequest: DragCopyRequest | null,
  leftPanel: PanelState,
  rightPanel: PanelState
) => {
  if (!dragCopyRequest) {
    return "";
  }

  if (dragCopyRequest.targetPath.trim()) {
    return dragCopyRequest.targetPath;
  }

  const targetPanel =
    dragCopyRequest.targetPanelId === "left" ? leftPanel : rightPanel;
  return getPanelAccessPath(targetPanel);
};

interface SelectedPathsArgs {
  openDialog: DialogType;
  dragCopyRequest: DragCopyRequest | null;
  isPasteMode: boolean;
  clipboard: ClipboardState | null;
  activePanel: PanelState;
}

// 복사·이동은 선택한 폴더의 하위 항목을 따로 처리하지 않는다(삭제는 백엔드가 같은 정리를 한다).
export const getSelectedPaths = (args: SelectedPathsArgs): string[] => {
  const paths = getRawSelectedPaths(args);
  return args.openDialog === "copy" || args.openDialog === "move"
    ? collapseNestedDirectoryPaths(paths)
    : paths;
};

// 대화상자가 처리할 원본 경로. 드래그 요청 > 붙여넣기(클립보드) > 활성 패널 선택 > 커서 항목 순으로 고른다.
const getRawSelectedPaths = ({
  openDialog,
  dragCopyRequest,
  isPasteMode,
  clipboard,
  activePanel,
}: SelectedPathsArgs): string[] => {
  if (openDialog === "copy" && dragCopyRequest) {
    return [...dragCopyRequest.sourcePaths];
  }

  if (isPasteCopyMoveDialogState({ openDialog, isPasteMode }) && clipboard) {
    return [...clipboard.paths];
  }

  const paths = Array.from(activePanel.selectedItems);
  const cursorFile = getCursorEntry(activePanel);
  if (paths.length === 0 && cursorFile) {
    // ".."는 상위 이동용 항목이라 작업 대상에서 뺀다.
    if (cursorFile.name !== "..") {
      paths.push(cursorFile.path);
    }
  }

  return paths;
};

interface ResolveTargetPathArgs {
  inputValue: string;
  isPasteMode: boolean;
  activePanel: PanelState;
  targetPanel: PanelState;
  openDialog: DialogType;
  dragCopyRequest: DragCopyRequest | null;
  dragCopyTargetPath: string;
}

// 입력창 값을 실제 대상 경로로 바꾼다. 상대 경로는 기준 패널의 접근 경로에 붙인다.
export const resolveTargetPath = ({
  inputValue,
  isPasteMode,
  activePanel,
  targetPanel,
  openDialog,
  dragCopyRequest,
  dragCopyTargetPath,
}: ResolveTargetPathArgs) => {
  const trimmedValue = inputValue.trim();
  if (!trimmedValue) {
    return "";
  }

  // 붙여넣기는 현재(활성) 패널 폴더로, 그 외에는 반대편 패널로 보낸다.
  const basePanel = isPasteMode ? activePanel : targetPanel;
  // 입력값이 표시 경로(currentPath) 그대로면 접근 경로(resolvedPath)로 바꾼다. 한글 NFC/NFD 차이는 정규화해 비교한다.
  const directPath =
    trimmedValue.normalize("NFC") === basePanel.currentPath.normalize("NFC")
      ? getPanelAccessPath(basePanel)
      : trimmedValue;
  const basePath =
    openDialog === "copy" && dragCopyRequest
      ? dragCopyTargetPath
      : getPanelAccessPath(basePanel);

  return isAbsolutePath(directPath)
    ? directPath
    : joinPath(basePath, directPath);
};
