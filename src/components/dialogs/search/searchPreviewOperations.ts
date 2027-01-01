import type { SearchResult } from "../../../hooks/useFileSystem";
import type { PanelState } from "../../../types/file";
import { getPanelAccessPath } from "../../../utils/panelPath";
import {
  getPathDirectoryName,
  isAbsolutePath,
  joinPath,
} from "../../../utils/path";

export { getPanelAccessPath };

export const isSearchResultDescendantOf = (path: string, parentPath: string) =>
  path === parentPath ||
  path.startsWith(`${parentPath}/`) ||
  path.startsWith(`${parentPath}\\`);

export const collapseSearchResults = (results: SearchResult[]) =>
  results.filter(
    (candidate) =>
      !results.some(
        (other) =>
          other.path !== candidate.path &&
          other.is_dir &&
          isSearchResultDescendantOf(candidate.path, other.path)
      )
  );

export const filterRemovedSearchResults = (
  currentResults: SearchResult[],
  removedResults: SearchResult[]
) =>
  currentResults.filter(
    (result) =>
      !removedResults.some((selected) =>
        selected.is_dir
          ? isSearchResultDescendantOf(result.path, selected.path)
          : result.path === selected.path
      )
  );

/**
 * 삭제·이동이 중간에 실패한 뒤, 원래 폴더에서 실제로 사라진 결과를 고른다.
 * 폴더를 읽지 못하면 사라졌는지 알 수 없으므로 남겨 둔다.
 */
export const findMissingSearchResults = async (
  results: SearchResult[],
  listDirectory: (path: string, showHidden: boolean) => Promise<{ name: string }[]>
) => {
  const directories = [
    ...new Set(results.map((result) => getPathDirectoryName(result.path))),
  ];
  const namesByDirectory = new Map<string, Set<string>>();

  await Promise.all(
    directories.map(async (directory) => {
      try {
        const entries = await listDirectory(directory, true);
        namesByDirectory.set(directory, new Set(entries.map((entry) => entry.name)));
      } catch (error) {
        console.error(error);
      }
    })
  );

  return results.filter((result) => {
    const names = namesByDirectory.get(getPathDirectoryName(result.path));
    return names !== undefined && !names.has(result.name);
  });
};

export const resolveSearchOperationTarget = (
  targetInput: string,
  targetPanel: PanelState
) => {
  const trimmedTarget = targetInput.trim();
  const directTarget =
    trimmedTarget.normalize("NFC") === targetPanel.currentPath.normalize("NFC")
      ? getPanelAccessPath(targetPanel)
      : trimmedTarget;

  return isAbsolutePath(directTarget)
    ? directTarget
    : joinPath(getPanelAccessPath(targetPanel), directTarget);
};
