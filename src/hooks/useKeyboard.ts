// 앱 전역 키보드 단축키를 window에 연결하는 훅. 실제 키 처리 로직은 keyboardShortcuts.ts에 있다.
import { useEffect } from "react";
import { useDialogStore } from "../store/dialogStore";
import { usePanelStore } from "../store/panelStore";
import { useFileSystem } from "./useFileSystem";
import { isMacPlatform, useAppCommands } from "./useAppCommands";
import { createKeyboardHandler } from "./keyboardShortcuts";
import { undoLastFileOperation } from "../features/undoLastFileOperation";

export function useKeyboard() {
  const openInfoDialog = useDialogStore((s) => s.openInfoDialog);
  const {
    openDialog,
    openPreview,
    openRename,
    openEditor,
    openCopy,
    openMove,
    openMkdir,
    openNewFile,
    openDelete,
    openPermanentDelete,
    openSearch,
    openSync,
    openCommandPalette,
    openWildcardSelect,
    invertSelection,
    runSelectionCommand,
    swapPanels,
    closeApp,
    syncOtherPanelToCurrentPath,
    copyCurrentPath,
    copyToClipboard,
    cutToClipboard,
    normalizeSelectionToNfc,
    pasteFromClipboard,
  } = useAppCommands();
  const fs = useFileSystem();
  const { cancelDirSizeScan, scanDirSize } = fs;
  const updateEntrySize = usePanelStore((s) => s.updateEntrySize);
  const updateEntrySizeEstimate = usePanelStore((s) => s.updateEntrySizeEstimate);
  const updateEntrySizeProgress = usePanelStore((s) => s.updateEntrySizeProgress);
  const setEntrySizeStatus = usePanelStore((s) => s.setEntrySizeStatus);
  const setPanelViewMode = usePanelStore((s) => s.setPanelViewMode);
  const goBack = usePanelStore((s) => s.goBack);
  const goForward = usePanelStore((s) => s.goForward);

  useEffect(() => {
    const handleKeyDown = createKeyboardHandler({
      isMac: isMacPlatform(),
      closeApp,
      copyCurrentPath,
      copyToClipboard,
      cutToClipboard,
      normalizeSelectionToNfc,
      cancelDirSizeScan,
      goBack,
      goForward,
      openCopy,
      openDelete,
      openPermanentDelete,
      openCommandPalette,
      openDialog,
      openEditor,
      openInfoDialog,
      openMkdir,
      openMove,
      openNewFile,
      openPreview,
      openRename,
      openSearch,
      openSync,
      openWildcardSelect,
      invertSelection,
      runSelectionCommand,
      pasteFromClipboard,
      scanDirSize,
      setEntrySizeStatus,
      setPanelViewMode,
      swapPanels,
      syncOtherPanelToCurrentPath,
      updateEntrySize,
      updateEntrySizeEstimate,
      updateEntrySizeProgress,
      undoLastFileOperation: () => undoLastFileOperation(fs),
    });

    // 캡처 단계로 등록해 패널·대화상자 등 하위 요소보다 먼저 단축키를 처리한다.
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [
    closeApp,
    cancelDirSizeScan,
    goBack,
    goForward,
    openCopy,
    openDelete,
    openPermanentDelete,
    openCommandPalette,
    openDialog,
    openEditor,
    openInfoDialog,
    openMkdir,
    openMove,
    openNewFile,
    openPreview,
    openRename,
    openSearch,
    openSync,
    openWildcardSelect,
    invertSelection,
    runSelectionCommand,
    swapPanels,
    setPanelViewMode,
    setEntrySizeStatus,
    copyCurrentPath,
    syncOtherPanelToCurrentPath,
    updateEntrySize,
    copyToClipboard,
    cutToClipboard,
    normalizeSelectionToNfc,
    pasteFromClipboard,
    scanDirSize,
    updateEntrySizeEstimate,
    updateEntrySizeProgress,
    fs,
  ]);
}
