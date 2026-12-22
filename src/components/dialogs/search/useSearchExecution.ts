import { useCallback, useRef, useState } from "react";
import {
  getErrorMessage,
  type SearchResult,
  type SearchSkipped,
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
type SearchFileSystem = Pick<ReturnType<typeof useFileSystem>, "searchFiles" | "cancelSearch">;

let searchJobCounter = 0;
const nextSearchJobId = () => `search-${Date.now()}-${searchJobCounter++}`;

interface UseSearchExecutionArgs {
  activePanel: PanelState;
  fs: SearchFileSystem;
}

/** 검색 옵션·결과·진행 상태를 관리하고 스트리밍 검색을 실행하는 훅. */
export const useSearchExecution = ({
  activePanel,
  fs,
}: UseSearchExecutionArgs) => {
  const { searchFiles, cancelSearch } = fs;
  const [searchOptions, setSearchOptions] = useState<SearchOptions>(
    createDefaultSearchOptions
  );
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);

  const [searchSkipped, setSearchSkipped] = useState<SearchSkipped | null>(null);
  // 사용자가 멈춰 결과가 일부만 있는 상태
  const [isSearchCancelled, setIsSearchCancelled] = useState(false);

  // 새 검색이나 초기화 뒤에 도착하는 이전 검색의 이벤트를 버리기 위한 번호
  const searchRunRef = useRef(0);
  // 백엔드에서 실행 중인 검색. 끝나면 null이 된다.
  const searchJobIdRef = useRef<string | null>(null);

  // 이전 검색의 이벤트를 버리고, 백엔드에서 아직 도는 검색도 멈춘다.
  const stopRunningSearch = useCallback(() => {
    searchRunRef.current += 1;
    const jobId = searchJobIdRef.current;
    searchJobIdRef.current = null;
    if (jobId) {
      void cancelSearch(jobId).catch((error) => {
        console.error("Failed to cancel search:", error);
      });
    }
  }, [cancelSearch]);

  /** 검색을 멈추고 이미 찾은 결과는 남긴다. */
  const handleCancelSearch = useCallback(() => {
    stopRunningSearch();
    setIsSearching(false);
    setIsSearchCancelled(true);
    setSearchProgress("");
  }, [stopRunningSearch]);

  const resetSearchExecution = useCallback(() => {
    stopRunningSearch();
    setSearchSkipped(null);
    setIsSearchCancelled(false);
    setIsSearching(false);
    setSearchOptions(createDefaultSearchOptions());
    setShowAdvancedOptions(false);
    setSearchError(null);
    setSearchResults([]);
    setSearchProgress("");
  }, [stopRunningSearch]);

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
    stopRunningSearch();
    const run = searchRunRef.current;
    const jobId = nextSearchJobId();
    searchJobIdRef.current = jobId;
    setIsSearching(true);
    setSearchSkipped(null);
    setIsSearchCancelled(false);
    setSearchResults([]);
    onSearchStart?.();
    setSearchError(null);
    setSearchProgress("");

    try {
      await searchFiles(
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
            searchJobIdRef.current = null;
            setSearchSkipped(event.payload.skipped ?? null);
            setIsSearching(false);
            setSearchProgress("");
          }
        },
        undefined,
        jobId
      );
    } catch (error) {
      console.error(error);
      if (run !== searchRunRef.current) return;
      searchJobIdRef.current = null;
      setSearchError(getErrorMessage(error, "Search failed."));
      setIsSearching(false);
      setSearchProgress("");
    }
  }, [activePanel, searchFiles, searchOptions, stopRunningSearch]);

  return {
    searchOptions,
    showAdvancedOptions,
    searchResults,
    isSearching,
    searchProgress,
    searchError,
    searchSkipped,
    isSearchCancelled,
    setSearchError,
    resetSearchExecution,
    updateSearchOption,
    toggleAdvancedOptions,
    removeResultsFromList,
    handleSearch,
    handleCancelSearch,
  };
};
