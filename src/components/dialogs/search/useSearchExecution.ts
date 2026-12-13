import { useCallback, useRef, useState } from "react";
import {
  getErrorMessage,
  type SearchResult,
  useFileSystem,
} from "../../../hooks/useFileSystem";
import type { PanelState } from "../../../types/file";
import type { SearchOptions } from "../../../types/search";
import type { SearchOptionChange } from "./SearchOptionsFields";
import { createDefaultSearchOptions } from "./searchOptions";
import {
  filterRemovedSearchResults,
  getPanelAccessPath,
} from "./searchPreviewOperations";

// 테스트에서 대체하기 쉽도록 검색 명령만 받는다
type SearchFileSystem = Pick<ReturnType<typeof useFileSystem>, "searchFiles">;

interface UseSearchExecutionArgs {
  activePanel: PanelState;
  fs: SearchFileSystem;
}

/** 검색 옵션·결과·진행 상태를 관리하고 스트리밍 검색을 실행하는 훅. */
export const useSearchExecution = ({
  activePanel,
  fs,
}: UseSearchExecutionArgs) => {
  const [searchOptions, setSearchOptions] = useState<SearchOptions>(
    createDefaultSearchOptions
  );
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);

  // 새 검색이나 초기화 뒤에 도착하는 이전 검색의 이벤트를 버리기 위한 번호
  const searchRunRef = useRef(0);

  const resetSearchExecution = useCallback(() => {
    searchRunRef.current += 1;
    setIsSearching(false);
    setSearchOptions(createDefaultSearchOptions());
    setShowAdvancedOptions(false);
    setSearchError(null);
    setSearchResults([]);
    setSearchProgress("");
  }, []);

  const updateSearchOption: SearchOptionChange = useCallback((key, value) => {
    setSearchOptions((current) => ({
      ...current,
      [key]: value,
    }));
  }, []);

  const toggleAdvancedOptions = useCallback(() => {
    setShowAdvancedOptions((current) => !current);
  }, []);

  const removeResultsFromList = useCallback((removedResults: SearchResult[]) => {
    setSearchResults((current) =>
      filterRemovedSearchResults(current, removedResults)
    );
  }, []);

  const handleSearch = useCallback(async (onSearchStart?: () => void) => {
    const query = searchOptions.query.trim();
    if (!query) return;

    // 새 검색 시작 시 이전 결과와 선택을 비운다
    const run = (searchRunRef.current += 1);
    setIsSearching(true);
    setSearchResults([]);
    onSearchStart?.();
    setSearchError(null);
    setSearchProgress("");

    try {
      await fs.searchFiles(
        // 표시 경로(currentPath)가 아니라 실제 접근 경로로 검색한다
        getPanelAccessPath(activePanel),
        {
          ...searchOptions,
          query,
        },
        (event) => {
          if (run !== searchRunRef.current) return;
          // 결과는 배치 이벤트로 나눠 들어오므로 기존 목록 뒤에 이어 붙인다
          if (event.type === "ResultBatch") {
            setSearchResults((current) => [...current, ...event.payload]);
          } else if (event.type === "Progress") {
            setSearchProgress(event.payload.current_dir);
          } else if (event.type === "Finished") {
            // 검색 종료는 Finished 이벤트로만 알 수 있다
            setIsSearching(false);
            setSearchProgress("");
          }
        }
      );
    } catch (error) {
      console.error(error);
      if (run !== searchRunRef.current) return;
      setSearchError(getErrorMessage(error, "Search failed."));
      setIsSearching(false);
      setSearchProgress("");
    }
  }, [activePanel, fs, searchOptions]);

  return {
    searchOptions,
    showAdvancedOptions,
    searchResults,
    isSearching,
    searchProgress,
    searchError,
    setSearchError,
    resetSearchExecution,
    updateSearchOption,
    toggleAdvancedOptions,
    removeResultsFromList,
    handleSearch,
  };
};
