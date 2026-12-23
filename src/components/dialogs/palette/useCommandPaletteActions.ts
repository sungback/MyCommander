// 명령 팔레트 항목이 호출하는 실제 동작을 모아 반환한다. 대부분 팔레트를 먼저 닫고 대화상자·작업을 연다.
import { useCallback, useMemo } from "react";
import { calculatePanelDirectories } from "../../../hooks/calculatePanelDirectories";
import { getErrorMessage, useFileSystem } from "../../../hooks/useFileSystem";
import { useClipboardStore } from "../../../store/clipboardStore";
import { useUiStore } from "../../../store/uiStore";
import { useDialogStore } from "../../../store/dialogStore";
import { useJobStore } from "../../../store/jobStore";
import { useFileOperationUndoStore } from "../../../store/fileOperationUndoStore";
import { submitZipSelectionJob } from "../../../features/fileOperationJobs";
import { undoLastFileOperation } from "../../../features/undoLastFileOperation";
import { refreshPanelsForDirectories } from "../../../store/panelRefresh";
import { usePanelStore } from "../../../store/panelStore";
import { useDialogPanels } from "../useDialogPanels";
import { useUpdateStore } from "../../../store/updateStore";
import { showTransientToast } from "../../../store/toastStore";
import { showClipboardResultToast } from "../../../features/clipboardToast";
import { resolveCompareTargets } from "../../../features/fileCompare";
import { runSelectionCommand } from "../../../features/selectionCommands";
import { writeClipboardText } from "../../../utils/clipboard";
import { getPathDirectoryName } from "../../../utils/path";
import {
  getPanelCommandPath,
  getPrimaryCommandTarget,
  getSelectedCommandPaths,
  type CommandPaletteActions,
} from "./commandPaletteActions";

/** 팔레트 동작 모음. isIdle이 true(팔레트 닫힘)이면 패널 변경으로 다시 계산하지 않는다(useDialogPanels). */
export const useCommandPaletteActions = (
  isIdle: boolean
): CommandPaletteActions => {
  const closeDialog = useDialogStore((state) => state.closeDialog);
  const setOpenDialog = useDialogStore((state) => state.setOpenDialog);
  const openRenameDialog = useDialogStore((state) => state.openRenameDialog);
  const openInfoDialog = useDialogStore((state) => state.openInfoDialog);
  const openAttributesDialog = useDialogStore((state) => state.openAttributesDialog);
  const openFileCompareDialog = useDialogStore((state) => state.openFileCompareDialog);
  const openPreviewDialog = useDialogStore((state) => state.openPreviewDialog);
  const activePanelId = usePanelStore((state) => state.activePanel);
  const { leftPanel, rightPanel } = useDialogPanels(isIdle);
  const showHiddenFiles = usePanelStore((state) => state.showHiddenFiles);
  const setShowHiddenFiles = usePanelStore((state) => state.setShowHiddenFiles);
  const swapPanels = usePanelStore((state) => state.swapPanels);
  const setActivePanel = usePanelStore((state) => state.setActivePanel);
  const setPath = usePanelStore((state) => state.setPath);
  const refreshPanel = usePanelStore((state) => state.refreshPanel);
  const setEntrySizeStatus = usePanelStore((state) => state.setEntrySizeStatus);
  const updateEntrySize = usePanelStore((state) => state.updateEntrySize);
  const updateEntrySizeEstimate = usePanelStore(
    (state) => state.updateEntrySizeEstimate
  );
  const updateEntrySizeProgress = usePanelStore(
    (state) => state.updateEntrySizeProgress
  );
  const setClipboard = useClipboardStore((state) => state.setClipboard);
  const clipboard = useClipboardStore((state) => state.clipboard);
  const upsertJob = useJobStore((state) => state.upsertJob);
  const fs = useFileSystem();

  const activePanel = activePanelId === "left" ? leftPanel : rightPanel;
  const selectedPaths = useMemo(
    () => getSelectedCommandPaths(activePanel),
    [activePanel]
  );
  const primaryTarget = useMemo(
    () => getPrimaryCommandTarget(activePanel, activePanelId),
    [activePanel, activePanelId]
  );
  // 실제 파일 접근용 경로. 화면에 보이는 currentPath와 다를 수 있다(심볼릭 링크·CloudStorage).
  const activeAccessPath = getPanelCommandPath(activePanel);

  // 압축은 작업 큐에 넣고 진행 대화상자로 보여 준다.
  const submitZipFromSelection = useCallback(
    async (distribution: boolean) => {
      if (selectedPaths.length === 0) {
        return;
      }
      closeDialog();
      try {
        const job = await submitZipSelectionJob(fs, selectedPaths, activePanel, distribution);
        upsertJob(job);
        setOpenDialog("progress");
        showTransientToast("압축 작업이 대기열에 추가되었습니다.");
      } catch (error) {
        console.error("Failed to create ZIP from selection:", error);
        showTransientToast("압축 작업을 시작하지 못했습니다.", { tone: "error" });
      }
    },
    [activePanel, closeDialog, fs, selectedPaths, setOpenDialog, upsertJob]
  );

  return useMemo<CommandPaletteActions>(
    () => ({
      calculateFolderSizes: async () => {
        closeDialog();
        showTransientToast("폴더 용량 계산을 시작했습니다.");
        const result = await calculatePanelDirectories({
          cancelDirSizeScan: fs.cancelDirSizeScan,
          panelId: activePanelId,
          panel: activePanel,
          scanDirSize: fs.scanDirSize,
          setEntrySizeStatus,
          updateEntrySize,
          updateEntrySizeEstimate,
          updateEntrySizeProgress,
        });

        showTransientToast(
          result.failed > 0
            ? `폴더 용량 계산 완료: ${result.completed}/${result.total}개`
            : `폴더 용량 계산 완료: ${result.completed}개`
        );
      },
      checkForUpdates: async () => {
        closeDialog();
        await useUpdateStore.getState().checkForUpdates({ force: true });
      },
      closeApp: async () => {
        closeDialog();
        try {
          await fs.quitApp();
        } catch (error) {
          console.error("Failed to quit app:", error);
        }
      },
      copyCurrentPath: async () => {
        closeDialog();
        try {
          await writeClipboardText(activePanel.currentPath);
          showTransientToast("경로를 복사했습니다.");
        } catch (error) {
          console.error("Failed to copy current path:", error);
          showTransientToast("클립보드를 사용할 수 없습니다.", { tone: "error" });
        }
      },
      copyToClipboard: async () => {
        if (selectedPaths.length === 0) {
          return;
        }
        closeDialog();
        // 앱 내부 클립보드에 먼저 담고, OS 클립보드 쓰기는 실패해도 내부 동작은 유지한다.
        setClipboard({
          paths: selectedPaths,
          operation: "copy",
          sourcePanel: activePanelId,
        });
        let wroteSystemClipboard = true;
        try {
          await fs.writeFilesToPasteboard(selectedPaths, "copy");
        } catch (error) {
          console.error("Failed to write copy paths to pasteboard:", error);
          wroteSystemClipboard = false;
        }

        showClipboardResultToast(selectedPaths.length, "copy", wroteSystemClipboard);
      },
      createZipFromSelection: () => submitZipFromSelection(false),
      createDistributionZipFromSelection: () => submitZipFromSelection(true),
      cutToClipboard: async () => {
        if (selectedPaths.length === 0) {
          return;
        }
        closeDialog();
        setClipboard({
          paths: selectedPaths,
          operation: "cut",
          sourcePanel: activePanelId,
        });
        let wroteSystemClipboard = true;
        try {
          await fs.writeFilesToPasteboard(selectedPaths, "cut");
        } catch (error) {
          console.error("Failed to write cut paths to pasteboard:", error);
          wroteSystemClipboard = false;
        }

        showClipboardResultToast(selectedPaths.length, "cut", wroteSystemClipboard);
      },
      extractZip: async () => {
        if (!primaryTarget) {
          return;
        }
        closeDialog();
        try {
          await fs.extractZip(primaryTarget.path);
          refreshPanelsForDirectories([getPathDirectoryName(primaryTarget.path)]);
          showTransientToast("압축을 해제했습니다.");
        } catch (error) {
          console.error("Failed to extract ZIP:", error);
          showTransientToast("압축을 해제하지 못했습니다.", { tone: "error" });
        }
      },
      openCopy: () => setOpenDialog("copy"),
      openDelete: () => setOpenDialog("delete"),
      openEditor: async () => {
        if (!primaryTarget) {
          return;
        }
        closeDialog();
        try {
          await fs.openInEditor(primaryTarget.path);
        } catch (error) {
          console.error("Failed to open editor:", error);
          window.alert(getErrorMessage(error, "Failed to open the editor."));
        }
      },
      // 아래 openInfo·openAttributes·openRename·openPreview는 대상 항목이 있는 패널을 활성화한 뒤 연다.
      openInfo: () => {
        if (!primaryTarget) {
          return;
        }
        setActivePanel(primaryTarget.panelId);
        openInfoDialog({
          panelId: primaryTarget.panelId,
          path: primaryTarget.path,
          entry: primaryTarget.entry,
        });
      },
      openAttributes: () => {
        if (!primaryTarget) {
          return;
        }
        setActivePanel(primaryTarget.panelId);
        openAttributesDialog({
          panelId: primaryTarget.panelId,
          path: primaryTarget.path,
          entry: primaryTarget.entry,
        });
      },
      openFileCompare: () => {
        const targets = resolveCompareTargets(leftPanel, rightPanel, activePanelId);
        if (!targets) {
          return;
        }
        openFileCompareDialog(targets);
      },
      openJobCenter: () => setOpenDialog("jobcenter"),
      openLocation: (path: string) => {
        closeDialog();
        setPath(activePanelId, path);
      },
      openMkdir: () => setOpenDialog("mkdir"),
      openMove: () => setOpenDialog("move"),
      openNewFile: () => setOpenDialog("newfile"),
      openPreview: () => {
        if (!primaryTarget) {
          return;
        }
        // 폴더는 읽을 파일 내용이 없어 미리보기를 열면 "Is a directory" 오류가 난다.
        if (primaryTarget.entry.kind === "directory") {
          closeDialog();
          showTransientToast("폴더는 미리보기를 지원하지 않습니다");
          return;
        }
        setActivePanel(primaryTarget.panelId);
        openPreviewDialog({
          panelId: primaryTarget.panelId,
          path: primaryTarget.path,
          entry: primaryTarget.entry,
        });
      },
      openRename: () => {
        if (!primaryTarget) {
          return;
        }
        setActivePanel(primaryTarget.panelId);
        openRenameDialog({
          panelId: primaryTarget.panelId,
          path: primaryTarget.path,
          entry: primaryTarget.entry,
        });
      },
      openSearch: () => setOpenDialog("search"),
      openPathInput: () => {
        closeDialog();
        useUiStore.getState().openPathInput(activePanelId);
      },
      openSettings: () => setOpenDialog("settings"),
      openSync: () => setOpenDialog("sync"),
      openWildcardSelect: (mode: "select" | "unselect" = "select") => {
        closeDialog();
        useDialogStore.getState().openWildcardDialog(mode);
      },
      invertSelection: () => {
        closeDialog();
        usePanelStore.getState().invertSelection(activePanelId);
        showTransientToast("선택이 반전되었습니다.");
      },
      openChecksum: (mode: "generate" | "verify") => {
        closeDialog();
        useDialogStore.getState().openChecksumDialog(mode);
      },
      openDuplicateFinder: () => {
        closeDialog();
        useDialogStore.getState().openDuplicatesDialog();
      },
      runSelectionCommand: (id) => {
        closeDialog();
        return runSelectionCommand(id);
      },
      openTerminal: async () => {
        closeDialog();
        try {
          // 표시 경로가 아닌 접근 경로로 연다.
          await fs.openInTerminal(activeAccessPath);
        } catch (error) {
          console.error("Failed to open terminal:", error);
          showTransientToast("터미널을 열 수 없습니다.", { tone: "error" });
        }
      },
      pasteFromClipboard: () => {
        if (!clipboard) {
          closeDialog();
          showTransientToast("붙여넣을 항목이 없습니다.", { tone: "warning" });
          return;
        }
        // 붙여넣기는 클립보드 작업 종류에 맞는 복사/이동 대화상자를 재사용한다.
        setOpenDialog(clipboard.operation === "copy" ? "copy" : "move");
      },
      swapPanels: () => {
        closeDialog();
        swapPanels();
      },
      syncOtherPanel: () => {
        closeDialog();
        const state = usePanelStore.getState();
        const targetPanelId = activePanelId === "left" ? "right" : "left";
        state.setPath(targetPanelId, activePanel.currentPath);
      },
      toggleHiddenFiles: () => {
        closeDialog();
        setShowHiddenFiles(!showHiddenFiles);
        refreshPanel(activePanelId);
        showTransientToast(
          showHiddenFiles ? "숨김 파일을 숨겼습니다." : "숨김 파일을 표시합니다."
        );
      },
      undoLastFileOperation: async () => {
        if (!useFileOperationUndoStore.getState().lastOperation) {
          return;
        }

        closeDialog();
        await undoLastFileOperation(fs);
      },
    }),
    [
      submitZipFromSelection,
      activeAccessPath,
      activePanel,
      activePanelId,
      clipboard,
      closeDialog,
      fs,
      openInfoDialog,
      openAttributesDialog,
      openFileCompareDialog,
      leftPanel,
      rightPanel,
      openPreviewDialog,
      openRenameDialog,
      primaryTarget,
      refreshPanel,
      selectedPaths,
      setActivePanel,
      setClipboard,
      setOpenDialog,
      setPath,
      setEntrySizeStatus,
      setShowHiddenFiles,
      showHiddenFiles,
      swapPanels,
      updateEntrySize,
      updateEntrySizeEstimate,
      updateEntrySizeProgress,
    ]
  );
};
