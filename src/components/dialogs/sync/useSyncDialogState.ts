import { useEffect, useRef, useState } from "react";
import { getErrorMessage, useFileSystem } from "../../../hooks/useFileSystem";
import type { PanelId, PanelState } from "../../../types/file";
import type { SyncDirection, SyncItem, SyncSkippedEntry } from "../../../types/sync";
import { buildSyncExecutionOperations } from "../../../features/syncExecution";
import { confirmTransferSpace } from "../../../features/transferSpaceCheck";
import { showTransientToast } from "../../../store/toastStore";
import {
  formatSyncExecutionFailures,
  getDifferingTopLevelNames,
  getPanelAccessPath,
  pickPanelPathsByName,
  selectAllPendingSyncItems,
  type SyncExecutionFailure,
  type SyncStage,
  updateSyncItemDirection,
} from "./syncDialogHelpers";

interface UseSyncDialogStateArgs {
  openDialog: string | null;
  leftPanel: PanelState;
  rightPanel: PanelState;
  showHiddenFiles: boolean;
  fs: ReturnType<typeof useFileSystem>;
  refreshPanel: (panel: PanelId) => void;
  setPanelSelection: (panel: PanelId, paths: string[]) => void;
  closeDialog: () => void;
}

/** 폴더 동기화 다이얼로그의 단계·경로·비교 결과·실행 진행 상태를 관리하는 훅. */
export const useSyncDialogState = ({
  openDialog,
  leftPanel,
  rightPanel,
  showHiddenFiles,
  fs,
  refreshPanel,
  setPanelSelection,
  closeDialog,
}: UseSyncDialogStateArgs) => {
  const [stage, setStage] = useState<SyncStage>("paths");
  const [leftPath, setLeftPath] = useState(getPanelAccessPath(leftPanel));
  const [rightPath, setRightPath] = useState(getPanelAccessPath(rightPanel));
  const [syncItems, setSyncItems] = useState<SyncItem[]>([]);
  const [skippedEntries, setSkippedEntries] = useState<SyncSkippedEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [executionProgress, setExecutionProgress] = useState({
    done: 0,
    total: 0,
  });

  // 초기화 전에 시작한 비교의 늦은 결과를 버리기 위한 번호
  const analysisRunRef = useRef(0);

  // 패널 객체 전체를 의존성에 넣으면 커서만 움직여도 비교 결과가 초기화되므로 필요한 경로만 꺼낸다.
  const leftAccessPath = getPanelAccessPath(leftPanel);
  const rightAccessPath = getPanelAccessPath(rightPanel);

  // 열릴 때(또는 패널 경로가 바뀔 때) 패널의 실제 접근 경로로 입력과 이전 결과를 초기화
  useEffect(() => {
    analysisRunRef.current += 1;
    if (openDialog === "sync") {
      setLeftPath(leftAccessPath);
      setRightPath(rightAccessPath);
      setStage("paths");
      setError(null);
      setSyncItems([]);
      setSkippedEntries([]);
      setExecuting(false);
    }
  }, [leftAccessPath, openDialog, rightAccessPath]);

  const handleStartAnalysis = async () => {
    if (!leftPath || !rightPath) {
      setError("Both paths must be specified.");
      return;
    }

    setStage("analyzing");
    setError(null);
    const run = (analysisRunRef.current += 1);

    try {
      const { items, skipped } = await fs.compareDirectories(
        leftPath,
        rightPath,
        showHiddenFiles
      );
      if (run !== analysisRunRef.current) return;
      setSyncItems(items);
      setSkippedEntries(skipped);
      setStage("results");
    } catch (error) {
      console.error(error);
      if (run !== analysisRunRef.current) return;
      setError(getErrorMessage(error, "Failed to analyze directories."));
      setStage("paths");
    }
  };

  const handleUpdateDirection = (
    index: number,
    newDirection: SyncDirection
  ) => {
    setSyncItems((current) =>
      updateSyncItemDirection(current, index, newDirection)
    );
  };

  const handleSelectAll = (
    targetDirection: Exclude<SyncDirection, "skip">
  ) => {
    setSyncItems((current) =>
      selectAllPendingSyncItems(current, targetDirection)
    );
  };

  // 비교 결과에서 차이가 있는 항목을 양쪽 패널에서 선택한다. 패널에 열린 폴더를 비교한 경우에만 가능하다.
  const handleSelectDifferences = () => {
    if (
      leftPath !== getPanelAccessPath(leftPanel) ||
      rightPath !== getPanelAccessPath(rightPanel)
    ) {
      setError("Differences can only be selected when comparing the folders open in the panels.");
      return;
    }

    const names = getDifferingTopLevelNames(syncItems);
    const leftPaths = pickPanelPathsByName(leftPanel.files, names);
    const rightPaths = pickPanelPathsByName(rightPanel.files, names);
    if (leftPaths.length === 0 && rightPaths.length === 0) {
      setError("No differing items to select in the panels.");
      return;
    }

    setPanelSelection("left", leftPaths);
    setPanelSelection("right", rightPaths);
    showTransientToast(`차이 항목 선택됨: 왼쪽 ${leftPaths.length}개, 오른쪽 ${rightPaths.length}개`);
    closeDialog();
  };

  const handleExecuteSync = async () => {
    const itemsToSync = syncItems.filter((item) => item.direction !== "skip");
    if (itemsToSync.length === 0) {
      setError("No items to synchronize.");
      return;
    }

    // 폴더 전체 작업에 포함되는 자식과 종류가 엇갈린 항목은 여기서 걸러진다
    const operations = buildSyncExecutionOperations(syncItems, leftPath, rightPath);
    if (operations.length === 0) {
      setError("No actionable items to synchronize.");
      return;
    }

    // 방향별로 대상 볼륨이 다르므로 방향마다 한 번씩 공간을 확인한다.
    const directionTargets = [
      ["toRight", rightPath],
      ["toLeft", leftPath],
    ] as const;
    for (const [direction, targetRoot] of directionTargets) {
      const sourcePaths = operations
        .filter((operation) => operation.direction === direction)
        .map((operation) => operation.sourcePath);
      if (!(await confirmTransferSpace(fs, sourcePaths, targetRoot, false))) {
        return;
      }
    }

    setStage("executing");
    setExecuting(true);
    setError(null);
    setExecutionProgress({ done: 0, total: operations.length });

    try {
      let completed = 0;
      const failures: SyncExecutionFailure[] = [];

      for (const operation of operations) {
        try {
          // 항목 하나가 실패해도 나머지는 계속 진행하고 마지막에 모아서 보고한다
          const isOneSided =
            operation.status === "LeftOnly" || operation.status === "RightOnly";
          if (!operation.targetPath) {
            throw new Error("Could not verify the destination. Compare again before synchronizing.");
          }
          if (isOneSided) {
            // 비교 뒤 생긴 항목은 덮어쓰면 안 된다.
            await fs.copyFiles([operation.sourcePath], operation.targetPath, false, false);
          } else {
            if (!operation.sourceRevision || !operation.targetRevision) {
              throw new Error("Could not verify the files. Compare again before synchronizing.");
            }
            await fs.copySyncFile(
              operation.sourcePath,
              operation.targetPath,
              operation.sourceRevision,
              operation.targetRevision
            );
          }
        } catch (itemError) {
          console.error(`Failed to sync ${operation.relPath}:`, itemError);
          failures.push({
            relPath: operation.relPath,
            message: getErrorMessage(itemError, "Unknown error"),
          });
        }
        completed++;
        setExecutionProgress({ done: completed, total: operations.length });
      }

      // 일부 실패해도 이미 복사된 항목이 있으므로 항상 갱신한다
      refreshPanel("left");
      refreshPanel("right");

      if (failures.length > 0) {
        setError(formatSyncExecutionFailures(failures));
        setStage("results");
        return;
      }

      closeDialog();
    } catch (error) {
      console.error(error);
      setError(getErrorMessage(error, "Sync operation failed."));
      setStage("results");
    } finally {
      setExecuting(false);
    }
  };

  const handleBack = () => {
    if (stage === "results") {
      setStage("paths");
      setError(null);
    }
  };

  return {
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
  };
};
