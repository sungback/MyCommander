import { useCallback, useState } from "react";
import type { SearchResult } from "../../../hooks/useFileSystem";
import { isSearchResultDescendantOf } from "./searchPreviewOperations";

export const useSearchResultSelection = (searchResults: SearchResult[]) => {
  const [selectedSearchPaths, setSelectedSearchPaths] = useState<Set<string>>(
    new Set()
  );

  const clearSearchSelection = useCallback(() => {
    setSelectedSearchPaths(new Set());
  }, []);

  /** 목록에서 빠진 결과(폴더면 하위 항목 포함)를 선택에서도 뺀다. */
  const deselectSearchResults = useCallback((removedResults: SearchResult[]) => {
    setSelectedSearchPaths(
      (current) =>
        new Set(
          [...current].filter(
            (path) =>
              !removedResults.some((removed) =>
                removed.is_dir
                  ? isSearchResultDescendantOf(path, removed.path)
                  : path === removed.path
              )
          )
        )
    );
  }, []);

  const selectAllSearchResults = useCallback(() => {
    setSelectedSearchPaths(new Set(searchResults.map((result) => result.path)));
  }, [searchResults]);

  const toggleSearchResultSelection = useCallback((path: string) => {
    setSelectedSearchPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const getSelectedSearchResults = useCallback(
    () => searchResults.filter((result) => selectedSearchPaths.has(result.path)),
    [searchResults, selectedSearchPaths]
  );

  return {
    selectedSearchPaths,
    clearSearchSelection,
    deselectSearchResults,
    selectAllSearchResults,
    toggleSearchResultSelection,
    getSelectedSearchResults,
  };
};
