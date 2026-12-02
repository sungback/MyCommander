import { useCallback, useState } from "react";
import {
  getErrorMessage,
  type SearchResult,
  useFileSystem,
} from "../../../hooks/useFileSystem";
import { confirmTransferSpace } from "../../../features/transferSpaceCheck";
import {
  refreshPanelsForDirectories,
  refreshPanelsForEntryPaths,
} from "../../../store/panelRefresh";
import type { PanelState } from "../../../types/file";
import { getPathDirectoryName } from "../../../utils/path";
import type { SearchOperation } from "./SearchOperationDialog";
import {
  collapseSearchResults,
  resolveSearchOperationTarget,
} from "./searchPreviewOperations";

// 충돌 이름이 많아도 메시지가 길어지지 않도록 앞 3개만 보여준다
const formatCopyConflictError = (conflicts: string[]) => {
  const preview = conflicts.slice(0, 3).join(", ");
  const suffix = conflicts.length > 3 ? ` and ${conflicts.length - 3} more` : "";
  return `Copy target has conflicting item name(s): ${preview}${suffix}`;
};

interface UseSearchResultOperationsArgs {
  selectedCount: number;
  getSelectedSearchResults: () => SearchResult[];
  clearSearchSelection: () => void;
  removeResultsFromList: (removedResults: SearchResult[]) => void;
  targetPanel: PanelState;
  fs: ReturnType<typeof useFileSystem>;
  setSearchError: (error: string | null) => void;
}

/** 검색 결과의 복사·이동·삭제 작업과 대상 입력 다이얼로그 상태를 관리하는 훅. */
export const useSearchResultOperations = ({
  selectedCount,
  getSelectedSearchResults,
  clearSearchSelection,
  removeResultsFromList,
  targetPanel,
  fs,
  setSearchError,
}: UseSearchResultOperationsArgs) => {
  const [isDeletingSearchResults, setIsDeletingSearchResults] = useState(false);
  const [searchOperation, setSearchOperation] = useState<SearchOperation | null>(
    null
  );
  const [searchOperationTarget, setSearchOperationTarget] = useState("");
  const [isApplyingSearchOperation, setIsApplyingSearchOperation] =
    useState(false);
  const [searchOperationError, setSearchOperationError] = useState<string | null>(
    null
  );

  const resetSearchOperation = useCallback(() => {
    setSearchOperation(null);
    setSearchOperationTarget("");
    setSearchOperationError(null);
  }, []);

  const openSearchOperationDialog = (operation: SearchOperation) => {
    if (selectedCount === 0) {
      return;
    }

    setSearchOperation(operation);
    setSearchOperationTarget(targetPanel.currentPath);
    setSearchOperationError(null);
  };

  const closeSearchOperationDialog = () => {
    if (isApplyingSearchOperation) {
      return;
    }

    resetSearchOperation();
  };

  const handleDeleteSearchResults = async () => {
    // 폴더와 그 하위 항목이 함께 선택되면 폴더만 남겨 중복 처리를 막는다
    const selectedResults = collapseSearchResults(getSelectedSearchResults());

    if (selectedResults.length === 0) {
      return;
    }

    try {
      setIsDeletingSearchResults(true);
      setSearchError(null);
      // permanent=false: 휴지통으로 이동한다. 실패해도 영구 삭제로 대체하지 않는다
      await fs.deleteFiles(
        selectedResults.map((result) => result.path),
        false
      );

      removeResultsFromList(selectedResults);
      clearSearchSelection();
      refreshPanelsForEntryPaths(selectedResults.map((result) => result.path));
    } catch (error) {
      console.error(error);
      setSearchError(
        getErrorMessage(error, "Failed to delete selected search results.")
      );
    } finally {
      setIsDeletingSearchResults(false);
    }
  };

  const handleSearchOperation = async () => {
    if (!searchOperation) {
      return;
    }

    const selectedResults = collapseSearchResults(getSelectedSearchResults());
    const trimmedTarget = searchOperationTarget.trim();
    if (selectedResults.length === 0 || !trimmedTarget) {
      return;
    }

    const resolvedTarget = resolveSearchOperationTarget(
      trimmedTarget,
      targetPanel
    );

    try {
      setIsApplyingSearchOperation(true);
      setSearchOperationError(null);

      const selectedPaths = selectedResults.map((result) => result.path);

      if (searchOperation === "copy") {
        // 복사는 덮어쓰기를 하지 않고 이름 충돌 시 실행 전에 중단한다
        const conflicts = await fs.checkCopyConflicts(selectedPaths, resolvedTarget);
        if (conflicts.length > 0) {
          setSearchOperationError(formatCopyConflictError(conflicts));
          return;
        }

        // 공간 부족 경고에서 사용자가 취소하면 작업하지 않는다
        if (!(await confirmTransferSpace(fs, selectedPaths, resolvedTarget, false))) {
          return;
        }

        await fs.copyFiles(selectedPaths, resolvedTarget);
      } else {
        if (!(await confirmTransferSpace(fs, selectedPaths, resolvedTarget, true))) {
          return;
        }

        await fs.moveFiles(selectedPaths, resolvedTarget);
        removeResultsFromList(selectedResults);
        clearSearchSelection();
      }

      // 대상 폴더와 원본이 있던 폴더를 모두 갱신해야 양쪽 패널이 맞는다
      refreshPanelsForDirectories([
        resolvedTarget,
        ...selectedResults.map((result) => getPathDirectoryName(result.path)),
      ]);
      resetSearchOperation();
    } catch (error) {
      console.error(error);
      setSearchOperationError(
        getErrorMessage(
          error,
          searchOperation === "copy"
            ? "Failed to copy selected search results."
            : "Failed to move selected search results."
        )
      );
    } finally {
      setIsApplyingSearchOperation(false);
    }
  };

  const updateSearchOperationTarget = (target: string) => {
    setSearchOperationTarget(target);
    if (searchOperationError) {
      setSearchOperationError(null);
    }
  };

  return {
    isDeletingSearchResults,
    searchOperation,
    searchOperationTarget,
    isApplyingSearchOperation,
    searchOperationError,
    resetSearchOperation,
    openSearchOperationDialog,
    closeSearchOperationDialog,
    handleDeleteSearchResults,
    handleSearchOperation,
    updateSearchOperationTarget,
  };
};
