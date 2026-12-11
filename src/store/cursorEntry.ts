import type { FileEntry, PanelState, PanelTabState } from "../types/file";
import { preserveCursorIndex } from "../utils/panelHelpers";

/**
 * 커서가 가리키는 항목. cursorIndex는 화면에 보이는 행(필터·펼친 하위 항목 포함)의 번호라서
 * 파일 목록이 저장해 둔 cursorEntry를 먼저 쓴다. 아직 저장 전(undefined)이면 목록에서 찾는다.
 */
export const getCursorEntry = (panel: PanelState): FileEntry | undefined =>
  panel.cursorEntry === undefined
    ? panel.files[panel.cursorIndex]
    : panel.cursorEntry ?? undefined;

/**
 * 목록이 바뀔 때 새 files 기준의 커서 번호를 정한다. 커서 항목이 펼친 하위 항목이면
 * files에 없으므로 번호를 그대로 두고, 보이는 위치는 파일 목록이 다시 맞춘다.
 */
export const resolveCursorIndex = (
  tab: PanelTabState,
  nextFiles: FileEntry[]
): number => {
  const path = tab.cursorEntry?.path;
  if (path === undefined) {
    return preserveCursorIndex(tab.files, tab.cursorIndex, nextFiles);
  }

  const nextIndex = nextFiles.findIndex((entry) => entry.path === path);
  if (nextIndex !== -1) return nextIndex;

  const currentIndex = tab.files.findIndex((entry) => entry.path === path);
  if (currentIndex === -1) return tab.cursorIndex;

  // 커서 항목이 사라졌으면 남은 다음 항목의 위치로 옮긴다.
  const remaining = new Set(nextFiles.map((entry) => entry.path));
  const survivorsBefore = tab.files
    .slice(0, currentIndex)
    .filter((entry) => remaining.has(entry.path)).length;
  return Math.min(survivorsBefore, Math.max(0, nextFiles.length - 1));
};
