import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useDialogStore } from "../../../store/dialogStore";
import { usePanelStore } from "../../../store/panelStore";
import { useFileSystem } from "../../../hooks/useFileSystem";
import type { SyncDirection } from "../../../types/sync";
import { Loader2 } from "lucide-react";
import {
  canSyncItem,
  getItemStatusLabel,
  getStatusColor,
} from "./syncDialogHelpers";
import { useSyncDialogState } from "./useSyncDialogState";

/** 두 폴더를 비교해 방향별로 동기화하는 다이얼로그. 단계(stage)에 따라 화면이 바뀐다. */
export const SyncDialog: React.FC = () => {
  const { openDialog, closeDialog } = useDialogStore();
  const fs = useFileSystem();
  const leftPanel = usePanelStore((s) => s.leftPanel);
  const rightPanel = usePanelStore((s) => s.rightPanel);
  const showHiddenFiles = usePanelStore((s) => s.showHiddenFiles);
  const refreshPanel = usePanelStore((s) => s.refreshPanel);
  const setPanelSelection = usePanelStore((s) => s.setSelection);

  const {
    stage,
    leftPath,
    setLeftPath,
    rightPath,
    setRightPath,
    syncItems,
    skippedEntries,
    error,
    executing,
    executionProgress,
    handleStartAnalysis,
    handleUpdateDirection,
    handleSelectAll,
    handleSelectDifferences,
    handleExecuteSync,
    handleBack,
  } = useSyncDialogState({
    openDialog,
    leftPanel,
    rightPanel,
    showHiddenFiles,
    fs,
    refreshPanel,
    setPanelSelection,
    closeDialog,
  });
  // 비교·실행 중에는 보조기술에 작업 중임을 알린다
  const isBusy = stage === "analyzing" || stage === "executing" || executing;
  const actionableItemCount = syncItems.filter((item) => item.direction !== "skip").length;

  return (
    <Dialog.Root open={openDialog === "sync"} onOpenChange={(open) => {
      // 실행 중에 닫으면 실패를 알릴 곳이 없어지므로 끝날 때까지 열어 둔다.
      if (!open && stage !== "executing" && !executing) closeDialog();
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm" />
        <Dialog.Content
          aria-busy={isBusy}
          onEscapeKeyDown={(event) => {
            // 전역 단축키 처리기도 닫지 않도록 기본 동작 취소로 알린다.
            if (stage === "executing" || executing) event.preventDefault();
          }}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg-panel border border-border-color rounded shadow-xl w-[700px] max-h-[80vh] z-50 p-4 focus:outline-none text-text-primary flex flex-col"
        >
          <Dialog.Title className="text-sm font-bold border-b border-border-color pb-2 mb-4">
            Folder Synchronization
          </Dialog.Title>
          <Dialog.Description className="sr-only">
            Compare two folders and synchronize the selected differences.
          </Dialog.Description>

          <div className="flex-1 overflow-y-auto mb-4">
            {/* Stage: Paths */}
            {stage === "paths" && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs text-text-secondary block mb-2">Left Directory</label>
                  <input
                    type="text"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={leftPath}
                    onChange={(e) => setLeftPath(e.target.value)}
                    className="w-full bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent-color"
                  />
                </div>
                <div>
                  <label className="text-xs text-text-secondary block mb-2">Right Directory</label>
                  <input
                    type="text"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={rightPath}
                    onChange={(e) => setRightPath(e.target.value)}
                    className="w-full bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent-color"
                  />
                </div>
                {error && (
                  <p className="text-xs text-red-400" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}

            {/* Stage: Analyzing */}
            {stage === "analyzing" && (
              <div
                className="flex flex-col items-center justify-center py-12"
                role="status"
                aria-live="polite"
              >
                <Loader2 className="w-8 h-8 animate-spin text-accent-color mb-4" />
                <p className="text-sm text-text-secondary">Comparing directories...</p>
              </div>
            )}

            {/* Stage: Results */}
            {stage === "results" && (
              <div className="space-y-4">
                <div className="text-xs text-text-secondary">
                  Found {syncItems.length} item(s) to compare
                </div>

                {skippedEntries.length > 0 && (
                  <div className="rounded border border-yellow-400/50 px-3 py-2 text-xs" role="alert">
                    <p className="text-yellow-400">
                      Skipped {skippedEntries.length} unreadable item(s). They were not compared and will not be synchronized.
                    </p>
                    <ul className="mt-1 max-h-24 overflow-y-auto text-text-secondary">
                      {skippedEntries.map((entry) => (
                        <li key={`${entry.side}:${entry.relPath}`} className="break-all">
                          {entry.side === "left" ? "Left" : "Right"}: {entry.relPath}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {syncItems.length === 0 ? (
                  <div
                    className="rounded border border-border-color bg-bg-primary px-4 py-8 text-center"
                    role="status"
                  >
                    <p className="text-sm font-medium text-text-primary">
                      {skippedEntries.length > 0
                        ? "No differences found in the items that could be read."
                        : "No differences found."}
                    </p>
                    <p className="mt-1 text-xs text-text-secondary">
                      The selected folders have no actionable sync items.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Control buttons */}
                    <div className="flex gap-2 flex-wrap">
                      <button
                        onClick={() => handleSelectAll("toRight")}
                        className="px-3 py-1 text-xs bg-bg-secondary hover:bg-bg-hover rounded border border-border-color transition-colors"
                      >
                        All →
                      </button>
                      <button
                        onClick={() => handleSelectAll("toLeft")}
                        className="px-3 py-1 text-xs bg-bg-secondary hover:bg-bg-hover rounded border border-border-color transition-colors"
                      >
                        All ←
                      </button>
                      <button
                        onClick={handleSelectDifferences}
                        className="px-3 py-1 text-xs bg-bg-secondary hover:bg-bg-hover rounded border border-border-color transition-colors"
                      >
                        Select in Panels
                      </button>
                    </div>

                    {/* Results table */}
                    <div className="border border-border-color rounded overflow-hidden" role="table">
                      <div className="grid grid-cols-4 gap-0 bg-bg-secondary border-b border-border-color text-xs font-semibold sticky top-0" role="row">
                        <div className="px-2 py-1.5" role="columnheader">File</div>
                        <div className="px-2 py-1.5" role="columnheader">Status</div>
                        <div className="px-2 py-1.5 col-span-2" role="columnheader">Direction</div>
                      </div>
                      <div className="max-h-96 overflow-y-auto" role="rowgroup">
                        {syncItems.map((item, idx) => (
                          <div
                            key={idx}
                            className="grid grid-cols-4 gap-0 border-b border-border-color text-xs hover:bg-bg-hover transition-colors"
                            role="row"
                          >
                            <div className="px-2 py-1.5 truncate" title={item.relPath} role="cell">
                              {item.relPath}
                            </div>
                            <div className={`px-2 py-1.5 ${getStatusColor(item.status)}`} role="cell">
                              {getItemStatusLabel(item)}
                            </div>
                            <div className="px-2 py-1.5 col-span-2" role="cell">
                              {/* 동일 항목과 파일/폴더 종류가 엇갈린 항목은 방향을 고를 수 없다 */}
                              {!canSyncItem(item) ? (
                                <span className="text-text-secondary">skip</span>
                              ) : (
                                <select
                                  aria-label={`Sync direction for ${item.relPath}`}
                                  value={item.direction}
                                  onChange={(e) =>
                                    handleUpdateDirection(
                                      idx,
                                      e.target.value as SyncDirection
                                    )
                                  }
                                  className="bg-bg-primary border border-border-color rounded px-1.5 py-0.5 text-xs focus:outline-none focus:border-accent-color"
                                >
                                  <option value="skip">skip</option>
                                  <option value="toRight">→</option>
                                  <option value="toLeft">←</option>
                                </select>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {error && (
                  <p className="text-xs text-red-400" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}

            {/* Stage: Executing */}
            {stage === "executing" && (
              <div className="space-y-4" role="status" aria-live="polite">
                <div className="flex items-center gap-2 mb-4">
                  <Loader2 className="w-4 h-4 animate-spin text-accent-color" />
                  <span className="text-sm text-text-secondary">
                    Synchronizing: {executionProgress.done}/{executionProgress.total}
                  </span>
                </div>
                <div className="w-full bg-bg-secondary rounded h-2 overflow-hidden">
                  <div
                    className="bg-accent-color h-full transition-all"
                    role="progressbar"
                    aria-label="Synchronization progress"
                    aria-valuemin={0}
                    aria-valuemax={executionProgress.total}
                    aria-valuenow={executionProgress.done}
                    style={{
                      width: `${
                        executionProgress.total > 0
                          ? (executionProgress.done / executionProgress.total) * 100
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Footer buttons */}
          <div className="border-t border-border-color pt-4 flex justify-end gap-2">
            {stage === "paths" && (
              <>
                <button
                  onClick={closeDialog}
                  className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary hover:bg-bg-hover rounded border border-border-color focus:outline-none focus:ring-1 focus:ring-accent-color transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleStartAnalysis}
                  className="px-4 py-1.5 min-w-[100px] text-sm bg-bg-selected hover:opacity-90 rounded border border-transparent focus:outline-none focus:ring-1 focus:ring-white transition-opacity"
                >
                  Analyze
                </button>
              </>
            )}

            {stage === "results" && (
              <>
                <button
                  onClick={handleBack}
                  className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary hover:bg-bg-hover rounded border border-border-color focus:outline-none focus:ring-1 focus:ring-accent-color transition-colors"
                >
                  Back
                </button>
                <button
                  onClick={closeDialog}
                  className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary hover:bg-bg-hover rounded border border-border-color focus:outline-none focus:ring-1 focus:ring-accent-color transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleExecuteSync}
                  disabled={executing || actionableItemCount === 0}
                  className="px-4 py-1.5 min-w-[100px] text-sm bg-bg-selected hover:opacity-90 rounded border border-transparent focus:outline-none focus:ring-1 focus:ring-white transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {executing ? "Syncing..." : "Synchronize"}
                </button>
              </>
            )}

            {stage === "executing" && (
              <button
                disabled
                className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary rounded border border-border-color opacity-60 cursor-not-allowed"
              >
                Processing...
              </button>
            )}

            {stage === "analyzing" && (
              <button
                disabled
                className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary rounded border border-border-color opacity-60 cursor-not-allowed"
              >
                Analyzing...
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
