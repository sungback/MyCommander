// 파일 작업 대화상자(생성·이름 변경·삭제·복사/이동·정보 등)를 한곳에서 렌더링하고, 선택 경로·입력값·오류 상태를 각 대화상자에 연결한다.
import React from "react";
import { useFileSystem } from "../../hooks/useFileSystem";
import { useClipboardStore } from "../../store/clipboardStore";
import { useDialogStore } from "../../store/dialogStore";
import { usePanelStore } from "../../store/panelStore";
import { CopyConflictDialog } from "./CopyConflictDialog";
import { TransferSpaceWarningDialog } from "./TransferSpaceWarningDialog";
import { CommandPalette } from "./palette/CommandPalette";
import { DeleteConfirmationDialog } from "./DeleteConfirmationDialog";
import { FileInfoDialog } from "./FileInfoDialog";
import { FileAttributesDialog } from "./FileAttributesDialog";
import { QuickPreviewDialog } from "./preview/QuickPreviewDialog";
import { SettingsDialog } from "./SettingsDialog";
import { TextInputOperationDialog } from "./TextInputOperationDialog";
import { UpdateDialog } from "./UpdateDialog";
import { WildcardSelectDialog } from "./WildcardSelectDialog";
import { ChecksumDialog } from "./ChecksumDialog";
import { DuplicateFinderDialog } from "./duplicates/DuplicateFinderDialog";
import { FileCompareDialog } from "./FileCompareDialog";
import { showTransientStatusMessage } from "../../hooks/useAppCommands";
import {
  getDragCopyTargetPath,
  getSelectedItemsText,
  getSelectedPaths,
} from "./dialogTargetPath";
import { getCursorEntry } from "../../store/cursorEntry";
import { useBasicFileOperationHandlers } from "./useBasicFileOperationHandlers";
import { useCopyMoveFlow } from "./useCopyMoveFlow";
import { useDialogInfo } from "./useDialogInfo";
import { useDialogInputState } from "./useDialogInputState";
import { useDialogPanels } from "./useDialogPanels";

export { getRenameSelectionEnd } from "./useDialogInputState";

/** 앱 전체 대화상자 호스트. 어떤 대화상자가 열릴지는 dialogStore의 openDialog가 정한다. */
export const DialogContainer: React.FC = () => {
  const {
    openDialog,
    dialogTarget,
    dragCopyRequest,
    closeDialog,
    setOpenDialog,
    openDragCopyDialog,
    isPasteMode,
    wildcardMode,
  } = useDialogStore();
  const updateEntrySize = usePanelStore((s) => s.updateEntrySize);
  const updateEntrySizeEstimate = usePanelStore((s) => s.updateEntrySizeEstimate);
  const activePanelId = usePanelStore((s) => s.activePanel);
  const selectByPattern = usePanelStore((s) => s.selectByPattern);
  const invertSelection = usePanelStore((s) => s.invertSelection);
  const { leftPanel, rightPanel } = useDialogPanels(
    openDialog === null && dragCopyRequest === null
  );
  const clipboard = useClipboardStore((s) => s.clipboard);
  const clearClipboard = useClipboardStore((s) => s.clearClipboard);

  const fs = useFileSystem();

  const activePanel = activePanelId === "left" ? leftPanel : rightPanel;
  const targetPanel = activePanelId === "left" ? rightPanel : leftPanel;
  const dragCopyTargetPath = getDragCopyTargetPath(
    dragCopyRequest,
    leftPanel,
    rightPanel
  );
  const infoPanel = dialogTarget?.panelId === "left" ? leftPanel : rightPanel;
  // 대상에 항목이 없으면 패널 목록에서 찾는다. 한글 경로의 NFC/NFD 차이를 정규화해 비교한다.
  const infoEntry = dialogTarget?.entry ?? (dialogTarget
    ? infoPanel.files.find(
        (entry) =>
          entry.path.normalize("NFC") === dialogTarget.path.normalize("NFC")
      ) ?? null
    : null);
  const livePaths = getSelectedPaths({
    openDialog,
    dragCopyRequest,
    isPasteMode,
    clipboard,
    activePanel,
  });
  // 삭제 대상은 확인창을 연 시점으로 고정한다. 창이 떠 있는 동안 목록·커서가 바뀌어도 따라가지 않는다.
  // 제출 중(progress)에는 유지해, 실패해 확인창이 다시 열려도 같은 대상을 보여준다.
  const frozenDeletePathsRef = React.useRef<string[] | null>(null);
  const isDeleteDialog =
    openDialog === "delete" || openDialog === "permanentDelete";
  if (isDeleteDialog) {
    frozenDeletePathsRef.current ??= livePaths;
  } else if (openDialog !== "progress") {
    frozenDeletePathsRef.current = null;
  }
  const selectedPaths =
    isDeleteDialog && frozenDeletePathsRef.current
      ? frozenDeletePathsRef.current
      : livePaths;

  const { infoSize, infoSizeStatus, infoLoading, infoError } = useDialogInfo({
    openDialog,
    dialogTarget,
    infoEntry,
    updateEntrySize,
    updateEntrySizeEstimate,
    fs,
  });

  const {
    inputValue,
    setInputValue,
    renameInputRef,
    handleRenameInputFocus,
  } = useDialogInputState({
    openDialog,
    dialogTarget,
    dragCopyRequest,
    dragCopyTargetPath,
    isPasteMode,
    activePanel,
    targetPanel,
  });

  const {
    operationError,
    setOperationError,
    isSubmitting,
    setIsSubmitting,
    conflictFiles,
    handleCopyMove,
    handleOverwriteAll,
    handleSkipExisting,
    clearConflictState,
  } = useCopyMoveFlow({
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
  });

  // 입력을 고치면 이전 시도의 오류 메시지는 지운다.
  const updateInputValue = (value: string) => {
    setInputValue(value);
    if (operationError) {
      setOperationError(null);
    }
  };

  const {
    handleMkdir,
    handleNewFile,
    handleRename,
    handleDelete,
    handlePermanentDelete,
  } = useBasicFileOperationHandlers({
    activePanel,
    dialogTarget,
    inputValue,
    selectedPaths,
    fs,
    closeDialog,
    setOpenDialog,
    setIsSubmitting,
    setOperationError,
  });

  // 와일드카드 선택의 기본 패턴: 커서가 확장자 있는 파일이면 같은 확장자, 아니면 전체.
  const cursorEntry = getCursorEntry(activePanel);
  const initialPattern = React.useMemo(() => {
    if (!cursorEntry || cursorEntry.name === ".." || cursorEntry.kind !== "file") {
      return "*.*";
    }
    const dotIndex = cursorEntry.name.lastIndexOf(".");
    if (dotIndex > 0 && dotIndex < cursorEntry.name.length - 1) {
      return `*.${cursorEntry.name.slice(dotIndex + 1)}`;
    }
    return "*.*";
  }, [cursorEntry]);

  const handleApplyWildcard = (pattern: string, mode: "select" | "unselect") => {
    const count = selectByPattern(activePanelId, pattern, mode);
    closeDialog();
    if (mode === "select") {
      showTransientStatusMessage(
        count > 0 ? `${count}개 항목이 선택되었습니다` : "일치하는 파일이 없습니다"
      );
    } else {
      showTransientStatusMessage(
        count > 0 ? `${count}개 항목이 선택 해제되었습니다` : "일치하는 파일이 없습니다"
      );
    }
  };

  const handleInvertSelection = () => {
    invertSelection(activePanelId);
    closeDialog();
    showTransientStatusMessage("선택이 반전되었습니다");
  };

  return (
    <>
      <TextInputOperationDialog
        isOpen={openDialog === "mkdir"}
        onClose={closeDialog}
        onSubmit={handleMkdir}
        title="Create New Directory"
        submitAutoFocus={false}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        value={inputValue}
        onValueChange={updateInputValue}
      >
        <p className="text-xs text-text-secondary mb-2">
          Create directory in: {activePanel.currentPath}
        </p>
      </TextInputOperationDialog>

      <TextInputOperationDialog
        isOpen={openDialog === "newfile"}
        onClose={closeDialog}
        onSubmit={handleNewFile}
        title="Create New File"
        submitAutoFocus={false}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        value={inputValue}
        onValueChange={updateInputValue}
      >
        <p className="text-xs text-text-secondary mb-2">
          Create file in: {activePanel.currentPath}
        </p>
      </TextInputOperationDialog>

      <TextInputOperationDialog
        isOpen={openDialog === "rename"}
        onClose={closeDialog}
        onSubmit={handleRename}
        onOpenAutoFocus={(event) => event.preventDefault()}
        title="Rename"
        submitLabel={isSubmitting ? "Renaming..." : "Rename"}
        submitAutoFocus={false}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        inputRef={renameInputRef}
        onFocus={handleRenameInputFocus}
        value={inputValue}
        onValueChange={updateInputValue}
      >
        <p className="text-xs text-text-secondary mb-2">
          Rename item in: {dialogTarget ? dialogTarget.path : activePanel.currentPath}
        </p>
      </TextInputOperationDialog>

      {/* "delete"는 휴지통 이동, "permanentDelete"는 되돌릴 수 없는 영구 삭제. 둘은 별도 핸들러로 분리한다. */}
      <DeleteConfirmationDialog
        isOpen={openDialog === "delete"}
        onClose={closeDialog}
        onSubmit={handleDelete}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        itemLabel={getSelectedItemsText(selectedPaths)}
      />

      <DeleteConfirmationDialog
        isOpen={openDialog === "permanentDelete"}
        onClose={closeDialog}
        onSubmit={handlePermanentDelete}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        itemLabel={getSelectedItemsText(selectedPaths)}
        permanent
      />

      <TextInputOperationDialog
        isOpen={openDialog === "copy"}
        onClose={closeDialog}
        onSubmit={() => handleCopyMove(false)}
        title={selectedPaths.length === 1 ? `Copy 1 file` : `Copy ${selectedPaths.length} files`}
        submitLabel={isSubmitting ? "Copying..." : "Copy"}
        submitAutoFocus={false}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        value={inputValue}
        onValueChange={updateInputValue}
      >
        <div className="text-sm mb-4">
          <span className="text-text-secondary">Selected: </span>
          <span className="font-medium text-accent-color break-all">
            {getSelectedItemsText(selectedPaths)}
          </span>
        </div>
        <p className="text-xs text-text-secondary mb-2">Copy to:</p>
      </TextInputOperationDialog>

      <TextInputOperationDialog
        isOpen={openDialog === "move"}
        onClose={closeDialog}
        onSubmit={() => handleCopyMove(true)}
        title={
          selectedPaths.length === 1
            ? `Move/Rename 1 file`
            : `Move/Rename ${selectedPaths.length} files`
        }
        submitLabel={isSubmitting ? "Moving..." : "Move"}
        submitAutoFocus={false}
        isSubmitting={isSubmitting}
        errorMessage={operationError}
        value={inputValue}
        onValueChange={updateInputValue}
      >
        <div className="text-sm mb-4">
          <span className="text-text-secondary">Selected: </span>
          <span className="font-medium text-accent-color break-all">
            {getSelectedItemsText(selectedPaths)}
          </span>
        </div>
        <p className="text-xs text-text-secondary mb-2">Move/Rename to:</p>
      </TextInputOperationDialog>

      <FileInfoDialog
        isOpen={openDialog === "info"}
        onClose={closeDialog}
        infoEntry={infoEntry}
        infoSize={infoSize}
        infoSizeStatus={infoSizeStatus}
        infoLoading={infoLoading}
        infoError={infoError}
        onEditAttributes={
          dialogTarget ? () => useDialogStore.getState().openAttributesDialog(dialogTarget) : undefined
        }
      />

      <FileAttributesDialog />

      <CopyConflictDialog
        isOpen={conflictFiles.length > 0}
        conflictFiles={conflictFiles}
        isSubmitting={isSubmitting}
        onClose={clearConflictState}
        onSkipExisting={handleSkipExisting}
        onOverwriteAll={handleOverwriteAll}
      />

      <TransferSpaceWarningDialog />

      <WildcardSelectDialog
        isOpen={openDialog === "wildcardSelect"}
        mode={wildcardMode}
        initialPattern={initialPattern}
        onClose={closeDialog}
        onSubmit={handleApplyWildcard}
        onInvert={handleInvertSelection}
      />

      <ChecksumDialog />
      <DuplicateFinderDialog />
      <FileCompareDialog />

      <QuickPreviewDialog />
      <SettingsDialog />
      <CommandPalette />
      <UpdateDialog />
    </>
  );
};
