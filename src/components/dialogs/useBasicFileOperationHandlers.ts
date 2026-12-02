import { getErrorMessage, useFileSystem } from "../../hooks/useFileSystem";
import type { DialogTarget, DialogType } from "../../store/dialogStore";
import { useFileOperationUndoStore } from "../../store/fileOperationUndoStore";
import { useJobStore } from "../../store/jobStore";
import { refreshPanelsForDirectories } from "../../store/panelRefresh";
import type { PanelState } from "../../types/file";
import { getPathDirectoryName, joinPath } from "../../utils/path";
import { getPanelAccessPath } from "./dialogTargetPath";

interface UseBasicFileOperationHandlersArgs {
  activePanel: PanelState;
  dialogTarget: DialogTarget | null;
  inputValue: string;
  selectedPaths: string[];
  fs: ReturnType<typeof useFileSystem>;
  closeDialog: () => void;
  setOpenDialog: (dialog: DialogType) => void;
  setIsSubmitting: (isSubmitting: boolean) => void;
  setOperationError: (errorMessage: string | null) => void;
}

/** 새 폴더·새 파일·이름 변경·삭제 다이얼로그의 제출 동작을 모은 훅. */
export const useBasicFileOperationHandlers = ({
  activePanel,
  dialogTarget,
  inputValue,
  selectedPaths,
  fs,
  closeDialog,
  setOpenDialog,
  setIsSubmitting,
  setOperationError,
}: UseBasicFileOperationHandlersArgs) => {
  const createInActivePanel = async (
    createEntry: (path: string) => Promise<unknown>,
    fallbackMessage: string
  ) => {
    if (!inputValue) {
      return;
    }

    // 표시 경로가 아니라 실제 접근 경로 기준으로 생성한다
    const panelPath = getPanelAccessPath(activePanel);
    const fullPath = joinPath(panelPath, inputValue);

    try {
      setIsSubmitting(true);
      setOperationError(null);
      await createEntry(fullPath);
      closeDialog();
      refreshPanelsForDirectories([panelPath]);
    } catch (error) {
      console.error(error);
      setOperationError(getErrorMessage(error, fallbackMessage));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMkdir = () =>
    createInActivePanel(
      fs.createDirectory,
      "Failed to create directory."
    );

  const handleNewFile = () =>
    createInActivePanel(
      fs.createFile,
      "Failed to create file."
    );

  const handleRename = async () => {
    if (!dialogTarget || !inputValue.trim()) {
      return;
    }

    try {
      setIsSubmitting(true);
      setOperationError(null);
      const sourcePath = dialogTarget.path;
      const targetName = inputValue.trim();
      const parentPath = getPathDirectoryName(sourcePath);
      const fullPath = parentPath ? joinPath(parentPath, targetName) : targetName;
      await fs.renameFile(sourcePath, fullPath);
      // 이름 변경은 되돌리기 기록을 남긴다
      useFileOperationUndoStore
        .getState()
        .recordRenameUndo(sourcePath, fullPath);
      closeDialog();
      refreshPanelsForDirectories([parentPath]);
    } catch (error) {
      console.error(error);
      setOperationError(
        getErrorMessage(error, "Failed to rename the selected item.")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // permanent=false는 휴지통 이동, true는 영구 삭제. 삭제는 작업 큐로 넘기고 진행 다이얼로그로 전환한다.
  const submitDelete = async (permanent: boolean) => {
    if (selectedPaths.length === 0) {
      return;
    }

    const deleteTargets = [...selectedPaths];
    try {
      setIsSubmitting(true);
      setOperationError(null);
      const job = await fs.submitJob({
        kind: "delete",
        paths: deleteTargets,
        permanent,
      });
      useJobStore.getState().upsertJob(job);
      setOpenDialog("progress");
    } catch (error) {
      console.error(error);
      // 제출 실패 시 원래 확인 다이얼로그(휴지통/영구 삭제)로 돌아가 오류를 보여준다. 휴지통 실패를 영구 삭제로 바꾸지 않는다.
      setOpenDialog(permanent ? "permanentDelete" : "delete");
      setOperationError(
        getErrorMessage(error, "Failed to delete selected items.")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    handleMkdir,
    handleNewFile,
    handleRename,
    handleDelete: () => submitDelete(false),
    handlePermanentDelete: () => submitDelete(true),
  };
};
