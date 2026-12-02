import { useEffect, useState } from "react";
import { ClipboardState } from "../../store/clipboardStore";
import { DialogType, DragCopyRequest } from "../../store/dialogStore";
import {
  submitCopyJob,
  submitMoveJobWithUndo,
} from "../../features/fileOperationJobs";
import { confirmTransferSpace } from "../../features/transferSpaceCheck";
import { useFileSystem, getErrorMessage } from "../../hooks/useFileSystem";
import { showTransientStatusMessage } from "../../hooks/useAppCommands";
import { PanelState } from "../../types/file";
import {
  COPY_MOVE_MISSING_TARGET_MESSAGE,
  filterNonConflictingSourcePaths,
  getCopyMoveFailureMessage,
  resolveConflictAction,
  type PendingCopy,
} from "./copyMoveConflict";
import { getPanelAccessPath, resolveTargetPath } from "./dialogTargetPath";

interface UseCopyMoveFlowArgs {
  openDialog: DialogType;
  dragCopyRequest: DragCopyRequest | null;
  dragCopyTargetPath: string;
  isPasteMode: boolean;
  activePanel: PanelState;
  targetPanel: PanelState;
  clipboard: ClipboardState | null;
  clearClipboard: () => void;
  selectedPaths: string[];
  inputValue: string;
  fs: ReturnType<typeof useFileSystem>;
  setOpenDialog: (dialog: DialogType) => void;
  openDragCopyDialog: (request: DragCopyRequest) => void;
  closeDialog: () => void;
}

// 한글 경로의 NFC/NFD 차이를 무시하고 비교한다
const pathsMatchNfc = (left: string, right: string) =>
  left.normalize("NFC") === right.normalize("NFC");

/** 복사·이동 다이얼로그의 제출, 이름 충돌 처리(덮어쓰기/기존 항목 건너뛰기), 작업 큐 등록을 담당하는 훅. */
export const useCopyMoveFlow = ({
  openDialog,
  dragCopyRequest,
  dragCopyTargetPath,
  isPasteMode,
  activePanel,
  targetPanel,
  clipboard,
  clearClipboard,
  selectedPaths,
  inputValue,
  fs,
  setOpenDialog,
  openDragCopyDialog,
  closeDialog,
}: UseCopyMoveFlowArgs) => {
  const [operationError, setOperationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [conflictFiles, setConflictFiles] = useState<string[]>([]);
  const [pendingCopy, setPendingCopy] = useState<PendingCopy | null>(null);

  // 다이얼로그가 바뀔 때마다 이전 오류·충돌 상태를 버린다
  useEffect(() => {
    setOperationError(null);
    setIsSubmitting(false);
    setConflictFiles([]);
    setPendingCopy(null);
  }, [openDialog]);

  const clearConflictState = () => {
    setConflictFiles([]);
    setPendingCopy(null);
  };

  const setCopyMoveError = (error: unknown, isMove: boolean) => {
    setOperationError(
      getErrorMessage(error, getCopyMoveFailureMessage(isMove))
    );
  };

  // 단일 항목 이동은 "폴더로 이동"인지 "새 이름으로 이동"인지 입력값으로 판별해야 한다.
  // 여러 항목이거나 구분자로 끝나거나 패널 폴더와 같은 경로면 폴더로 본다.
  const isDirectoryMoveTarget = (paths: string[], targetPath: string) => {
    if (paths.length !== 1) {
      return true;
    }

    const trimmedInput = inputValue.trim();
    if (trimmedInput.endsWith("/") || trimmedInput.endsWith("\\")) {
      return true;
    }

    const basePanel = isPasteMode ? activePanel : targetPanel;
    return (
      pathsMatchNfc(trimmedInput, basePanel.currentPath) ||
      pathsMatchNfc(targetPath, getPanelAccessPath(basePanel))
    );
  };

  const executeCopyMove = async (
    isMove: boolean,
    paths: string[],
    targetPath: string,
    keepBoth: boolean = false,
    overwrite: boolean = false
  ): Promise<boolean> => {
    if (paths.length === 0 || targetPath.trim().length === 0) {
      throw new Error(
        isMove
          ? "No source files or target folder available for move."
          : "No source files or target folder available for copy."
      );
    }

    // 공간이 부족하면 경고만 하고, 사용자가 취소하면 지금 다이얼로그로 돌아간다.
    if (!(await confirmTransferSpace(fs, paths, targetPath, isMove))) {
      return false;
    }

    // 진행 다이얼로그를 먼저 띄우고, 제출이 실패하면 아래 catch에서 원래 다이얼로그로 되돌린다
    setOpenDialog("progress");
    try {
      if (isMove) {
        await submitMoveJobWithUndo({
          client: fs,
          sourcePaths: paths,
          targetDir: targetPath,
          targetIsDirectory: isDirectoryMoveTarget(paths, targetPath),
          overwrite,
        });
      } else {
        await submitCopyJob(fs, {
          sourcePaths: paths,
          targetPath,
          keepBoth,
          overwrite,
        });
      }

      // 잘라내기 붙여넣기는 작업이 큐에 들어간 뒤에만 클립보드를 비운다
      if (isPasteMode && clipboard?.operation === "cut") {
        clearClipboard();
      }
      if (isMove) {
        showTransientStatusMessage("이동 작업이 대기열에 추가되었습니다.");
      }
      return true;
    } catch (error) {
      console.error(error);
      // 드래그 복사는 드래그 전용 다이얼로그로 복원한다
      if (!isMove && dragCopyRequest) {
        openDragCopyDialog({
          ...dragCopyRequest,
          targetPath: dragCopyTargetPath,
        });
      } else {
        setOpenDialog(isMove ? "move" : "copy");
      }
      throw error;
    }
  };

  const handleCopyMove = async (isMove: boolean) => {
    if (!inputValue || selectedPaths.length === 0) return;

    try {
      setIsSubmitting(true);
      setOperationError(null);
      const targetPath = resolveTargetPath({
        inputValue,
        isPasteMode,
        activePanel,
        targetPanel,
        openDialog,
        dragCopyRequest,
        dragCopyTargetPath,
      });

      const conflicts = await fs.checkCopyConflicts(selectedPaths, targetPath);
      if (conflicts.length > 0) {
        // 붙여넣기 복사는 확인 없이 두 파일을 모두 남긴다(keepBoth)
        if (isPasteMode && !isMove) {
          if (!(await executeCopyMove(false, selectedPaths, targetPath, true))) {
            setIsSubmitting(false);
          }
          return;
        }

        setConflictFiles(conflicts);
        setPendingCopy({ isMove, allPaths: selectedPaths, targetPath });
        setIsSubmitting(false);
        return;
      }

      if (!(await executeCopyMove(isMove, selectedPaths, targetPath))) {
        setIsSubmitting(false);
      }
    } catch (error) {
      console.error(error);
      setCopyMoveError(error, isMove);
      setIsSubmitting(false);
    }
  };

  const handleOverwriteAll = async () => {
    const conflictAction = resolveConflictAction({
      pendingCopy,
      dragCopyRequest,
      dragCopyTargetPath,
    });

    if (!conflictAction) {
      setOperationError(COPY_MOVE_MISSING_TARGET_MESSAGE);
      return;
    }

    try {
      setIsSubmitting(true);
      await executeCopyMove(
        conflictAction.isMove,
        conflictAction.sourcePaths,
        conflictAction.targetPath,
        false,
        true
      );
    } catch (error) {
      console.error(error);
      setCopyMoveError(error, conflictAction.isMove);
    } finally {
      setIsSubmitting(false);
      clearConflictState();
    }
  };

  // 충돌한 항목을 제외하고 나머지만 처리한다
  const handleSkipExisting = async () => {
    const conflictAction = resolveConflictAction({
      pendingCopy,
      dragCopyRequest,
      dragCopyTargetPath,
    });

    if (!conflictAction) {
      setOperationError(COPY_MOVE_MISSING_TARGET_MESSAGE);
      return;
    }

    try {
      setIsSubmitting(true);
      const nonConflicting = filterNonConflictingSourcePaths(
        conflictAction.sourcePaths,
        conflictFiles
      );
      if (nonConflicting.length > 0) {
        await executeCopyMove(
          conflictAction.isMove,
          nonConflicting,
          conflictAction.targetPath
        );
      } else {
        closeDialog();
      }
    } catch (error) {
      console.error(error);
      setCopyMoveError(error, conflictAction.isMove);
    } finally {
      setIsSubmitting(false);
      clearConflictState();
    }
  };

  return {
    operationError,
    setOperationError,
    isSubmitting,
    setIsSubmitting,
    conflictFiles,
    handleCopyMove,
    handleOverwriteAll,
    handleSkipExisting,
    clearConflictState,
  };
};
