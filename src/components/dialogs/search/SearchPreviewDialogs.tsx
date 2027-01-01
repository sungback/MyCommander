// 검색 다이얼로그 조립부: 검색 실행·선택·복사/이동/삭제 훅과 하위 UI를 연결한다.
import React, { useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Resizable } from "re-resizable";
import { useFileSystem } from "../../../hooks/useFileSystem";
import { useDialogStore } from "../../../store/dialogStore";
import { usePanelStore } from "../../../store/panelStore";
import { SearchOperationDialog } from "./SearchOperationDialog";
import { SearchOptionsFields } from "./SearchOptionsFields";
import { SearchQueryBar } from "./SearchQueryBar";
import { SearchResultsPanel } from "./SearchResultsPanel";
import { useSearchExecution } from "./useSearchExecution";
import { usePersistentDialogSize } from "../usePersistentDialogSize";
import { useSearchResultOperations } from "./useSearchResultOperations";
import { useSearchResultSelection } from "./useSearchResultSelection";

// 다이얼로그 크기를 localStorage에 기억하는 키
const SEARCH_DIALOG_SIZE_KEY = "mycommander:search-dialog-size";
const DEFAULT_DIALOG_SIZE = { width: 700, height: 560 };

/** 검색 다이얼로그. 활성 패널을 검색 대상, 반대 패널을 복사/이동 기본 대상으로 쓴다. */
export const SearchPreviewDialogs: React.FC = () => {
  const { openDialog, closeDialog } = useDialogStore();
  const fs = useFileSystem();

  const activePanelId = usePanelStore((state) => state.activePanel);
  const leftPanel = usePanelStore((state) => state.leftPanel);
  const rightPanel = usePanelStore((state) => state.rightPanel);
  const activePanel = activePanelId === "left" ? leftPanel : rightPanel;
  const targetPanel = activePanelId === "left" ? rightPanel : leftPanel;

  const {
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
  } = useSearchExecution({
    activePanel,
    fs,
  });
  const {
    selectedSearchPaths,
    clearSearchSelection,
    deselectSearchResults,
    selectAllSearchResults,
    toggleSearchResultSelection,
    getSelectedSearchResults,
  } = useSearchResultSelection(searchResults);
  const { dialogSize, resizeDialog } = usePersistentDialogSize(
    SEARCH_DIALOG_SIZE_KEY,
    DEFAULT_DIALOG_SIZE
  );

  const {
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
  } = useSearchResultOperations({
    selectedCount: selectedSearchPaths.size,
    getSelectedSearchResults,
    clearSearchSelection,
    deselectSearchResults,
    removeResultsFromList,
    targetPanel,
    fs,
    setSearchError,
  });

  // 다이얼로그가 닫히면 이전 검색 결과와 작업 상태가 다음 열림에 남지 않도록 초기화
  useEffect(() => {
    if (openDialog !== "search") {
      resetSearchExecution();
      resetSearchOperation();
    }
  }, [openDialog, resetSearchExecution, resetSearchOperation]);

  return (
    <>
      <Dialog.Root open={openDialog === "search"} onOpenChange={(open) => !open && closeDialog()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 focus:outline-none">
            <Resizable
              size={dialogSize}
              minWidth={560}
              minHeight={480}
              maxWidth={Math.round(window.innerWidth * 0.95)}
              maxHeight={Math.round(window.innerHeight * 0.92)}
              enable={{
                right: true,
                bottom: true,
                bottomRight: true,
                left: false,
                top: false,
                topLeft: false,
                topRight: false,
                bottomLeft: false,
              }}
              onResizeStop={(_event, _direction, _ref, delta) => {
                resizeDialog(delta);
              }}
              handleComponent={{
                bottomRight: (
                  <div className="absolute bottom-1 right-1 w-3 h-3 opacity-40 hover:opacity-90 transition-opacity">
                    <svg
                      viewBox="0 0 8 8"
                      fill="currentColor"
                      className="text-text-secondary w-full h-full"
                    >
                      <circle cx="6" cy="6" r="1" />
                      <circle cx="3" cy="6" r="1" />
                      <circle cx="6" cy="3" r="1" />
                    </svg>
                  </div>
                ),
              }}
              className="bg-bg-panel border border-border-color rounded shadow-xl text-text-primary overflow-hidden"
              style={{ display: "flex", flexDirection: "column" }}
            >
              <div className="p-4 flex flex-col h-full overflow-hidden">
                <Dialog.Title className="text-sm font-bold border-b border-border-color pb-2 mb-2">
                  Search in {activePanel.currentPath}
                </Dialog.Title>

                <SearchQueryBar
                  query={searchOptions.query}
                  scope={searchOptions.scope}
                  showAdvancedOptions={showAdvancedOptions}
                  isSearching={isSearching}
                  onQueryChange={(query) => updateSearchOption("query", query)}
                  onScopeChange={(scope) => updateSearchOption("scope", scope)}
                  onToggleAdvancedOptions={toggleAdvancedOptions}
                  onSearch={() => void handleSearch(clearSearchSelection)}
                  onCancel={handleCancelSearch}
                />

                {showAdvancedOptions ? (
                  <SearchOptionsFields
                    searchOptions={searchOptions}
                    onChange={updateSearchOption}
                  />
                ) : null}

                <SearchResultsPanel
                  searchOptionsQuery={searchOptions.query}
                  searchResults={searchResults}
                  selectedSearchPaths={selectedSearchPaths}
                  isSearching={isSearching}
                  isDeletingSearchResults={isDeletingSearchResults}
                  searchProgress={searchProgress}
                  searchError={searchError}
                  searchSkipped={searchSkipped}
                  isSearchCancelled={isSearchCancelled}
                  onSelectAll={selectAllSearchResults}
                  onClearSelection={clearSearchSelection}
                  onOpenOperation={openSearchOperationDialog}
                  onDelete={() => void handleDeleteSearchResults()}
                  onToggleSelection={toggleSearchResultSelection}
                />

                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="px-4 py-1.5 text-sm bg-bg-secondary hover:bg-bg-hover rounded border border-border-color"
                  >
                    Close
                  </button>
                </div>
              </div>
            </Resizable>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <SearchOperationDialog
        operation={searchOperation}
        selectedCount={selectedSearchPaths.size}
        target={searchOperationTarget}
        error={searchOperationError}
        isApplying={isApplyingSearchOperation}
        onClose={closeSearchOperationDialog}
        onTargetChange={updateSearchOperationTarget}
        onSubmit={() => void handleSearchOperation()}
      />
    </>
  );
};
