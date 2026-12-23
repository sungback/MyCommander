import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { calculatePanelDirectories } from "../../hooks/calculatePanelDirectories";
import { useContextMenuStore } from "../../store/contextMenuStore";
import { useDialogStore } from "../../store/dialogStore";
import { usePanelStore } from "../../store/panelStore";
import { useJobStore } from "../../store/jobStore";
import { FileEntry } from "../../types/file";
import {
  submitZipDirectoryJob,
  submitZipSelectionJob,
} from "../../features/fileOperationJobs";
import { useFileSystem } from "../../hooks/useFileSystem";
import {
  cancelManualDirectorySizeScan,
  scanDirectorySizeWithProgress,
} from "../../hooks/manualDirectorySizeScan";
import { formatSize } from "../../utils/format";
import { writeClipboardText } from "../../utils/clipboard";
import { runNfcRename } from "../../features/normalizeFilenamesToNfc";
import { showTransientToast } from "../../store/toastStore";

// 네이티브 컨텍스트 메뉴 클릭 시점의 store 값으로 대상 패널·항목을 구한다.
// 이벤트 핸들러가 한 번만 등록되므로 렌더 값 대신 getState()로 최신 상태를 읽는다.
const resolveContext = () => {
  const { panelId, targetPath, targetEntry } = useContextMenuStore.getState();
  const panelState = usePanelStore.getState();

  if (!panelId) {
    return null;
  }

  const panel = panelId === "left" ? panelState.leftPanel : panelState.rightPanel;
  const resolvedTargetEntry: FileEntry | null =
    // 항목이 직접 전달되지 않았으면 경로로 패널 목록에서 찾는다(한글 NFC/NFD 차이 무시)
    targetEntry ??
    (targetPath !== null
      ? panel.files.find((entry) => entry.path.normalize("NFC") === targetPath.normalize("NFC")) ??
        null
      : null);

  return {
    panelId,
    targetPath,
    panel,
    targetEntry: resolvedTargetEntry,
  };
};

/** UI는 없고, Tauri 네이티브 컨텍스트 메뉴의 "context-menu-action" 이벤트를 받아 실제 동작으로 연결한다. */
export const ContextMenu: React.FC = () => {
  const fs = useFileSystem();

  useEffect(() => {
    let isMounted = true;

    const attachListener = async () => {
      const unlisten = await listen<string>("context-menu-action", async (event) => {
        if (!isMounted) {
          return;
        }

        const context = resolveContext();
        if (!context) {
          return;
        }

        const { panelId, panel, targetPath, targetEntry } = context;
        const { setOpenDialog, openRenameDialog, openInfoDialog, closeDialog } =
          useDialogStore.getState();
        const {
          setActivePanel,
          refreshPanel,
          setEntrySizeStatus,
          updateEntrySize,
          updateEntrySizeEstimate,
          updateEntrySizeProgress,
        } = usePanelStore.getState();
        const { closeContextMenu } = useContextMenuStore.getState();

        // 메뉴를 연 패널을 먼저 활성화해야 다이얼로그가 올바른 패널 기준으로 열린다
        const openDialogForPanel = (
          dialog: "copy" | "move" | "delete" | "mkdir" | "newfile" | "search"
        ) => {
          setActivePanel(panelId);
          setOpenDialog(dialog);
          closeContextMenu();
        };

        try {
          switch (event.payload) {
            case "info":
              if (!targetPath) {
                return;
              }
              setActivePanel(panelId);
              openInfoDialog({ panelId, path: targetPath, entry: targetEntry || undefined });
              closeContextMenu();
              return;
            case "reveal":
              await revealItemInDir(targetPath ?? panel.currentPath);
              closeContextMenu();
              return;
            case "terminal":
              await fs.openInTerminal(targetPath ?? panel.currentPath);
              closeContextMenu();
              return;
            case "calculate-size":
              setActivePanel(panelId);
              closeContextMenu();
              // 특정 폴더를 우클릭한 경우: 이미 계산 중이면 이 요청이 취소로 동작한다(토글)
              if (targetPath && targetEntry?.kind === "directory" && targetEntry.name !== "..") {
                if (await cancelManualDirectorySizeScan(targetPath)) {
                  showTransientToast("폴더 용량 계산을 취소했습니다.", { tone: "warning" });
                  return;
                }

                showTransientToast("폴더 용량 계산을 시작했습니다.");
                try {
                  const result = await scanDirectorySizeWithProgress({
                    cancelDirSizeScan: fs.cancelDirSizeScan,
                    panelId,
                    path: targetPath,
                    scanDirSize: fs.scanDirSize,
                    setEntrySizeStatus,
                    updateEntrySize,
                    updateEntrySizeEstimate,
                    updateEntrySizeProgress,
                  });

                  if (result.status === "cancelled") {
                    showTransientToast("폴더 용량 계산을 취소했습니다.", {
                      tone: "warning",
                    });
                  } else if (typeof result.size === "number") {
                    // 하한값(limited)이면 "≥", 부분 결과(partial)면 "+"로 정확하지 않음을 표시
                    const prefix = result.isLimited ? "≥" : "";
                    const suffix = result.isPartial ? "+" : "";
                    showTransientToast(
                      `${targetEntry.name}: ${prefix}${formatSize(result.size)}${suffix}`
                    );
                  }
                } catch (error) {
                  setEntrySizeStatus(panelId, targetPath, "error");
                  throw error;
                }
                return;
              }

              // 대상 폴더가 없으면 패널의 모든 폴더를 계산한다
              showTransientToast("폴더 용량 계산을 시작했습니다.");
              {
                const result = await calculatePanelDirectories({
                  cancelDirSizeScan: fs.cancelDirSizeScan,
                  panelId,
                  panel,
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
              }
              return;
            case "create-zip":
            case "create-distribution-zip": {
              if (!targetPath || !targetEntry || targetEntry.name === "..") {
                return;
              }
              setActivePanel(panelId);
              const distribution = event.payload === "create-distribution-zip";
              // 2개 이상 선택되어 있으면 선택 전체를, 아니면 우클릭한 폴더 하나를 압축한다
              const selectedPaths = [...panel.selectedItems];
              const submittedJob =
                selectedPaths.length > 1
                  ? await submitZipSelectionJob(fs, selectedPaths, panel, distribution)
                  : await (async () => {
                      if (targetEntry.kind !== "directory") {
                        closeDialog();
                        return null;
                      }

                      return submitZipDirectoryJob(fs, targetPath, distribution);
                    })();

              if (!submittedJob) {
                return;
              }

              useJobStore.getState().upsertJob(submittedJob);
              setOpenDialog("progress");
              showTransientToast("압축 작업이 대기열에 추가되었습니다.");
              refreshPanel(panelId);
              closeContextMenu();
              return;
            }
            case "extract-zip":
              if (!targetPath || !targetEntry || targetEntry.kind !== "file") {
                return;
              }
              setActivePanel(panelId);
              await fs.extractZip(targetPath);
              refreshPanel(panelId);
              closeContextMenu();
              return;
            case "copy-path":
              await writeClipboardText(targetPath ?? panel.currentPath);
              showTransientToast("경로를 복사했습니다.");
              closeContextMenu();
              return;
            case "copy":
            case "move":
            case "delete":
            case "mkdir":
            case "newfile":
            case "search":
              openDialogForPanel(event.payload);
              return;
            case "rename":
              if (!targetPath || !targetEntry || targetEntry.name === "..") {
                return;
              }
              setActivePanel(panelId);
              openRenameDialog({ panelId, path: targetPath, entry: targetEntry });
              closeContextMenu();
              return;
            case "normalize-filename-nfc": {
              if (!targetPath || !targetEntry || targetEntry.name === "..") {
                return;
              }

              setActivePanel(panelId);
              // 선택한 여러 항목 중 하나를 우클릭했으면 선택 전체를, 아니면 우클릭한 항목만 바꾼다.
              const nfcPaths =
                panel.selectedItems.size > 1 && panel.selectedItems.has(targetPath)
                  ? [...panel.selectedItems]
                  : [targetPath];
              await runNfcRename(nfcPaths, fs.renameFile);
              closeContextMenu();
              return;
            }
            case "refresh":
              refreshPanel(panelId);
              closeContextMenu();
              return;
            default:
              return;
          }
        } catch (error) {
          console.error("Failed to handle native context menu action:", error);
          // 압축 취소 여부를 오류 문구로 구분하기 위해 메시지를 문자열로 정규화한다
          const message =
            error instanceof Error
              ? error.message
              : typeof error === "string"
                ? error
                : "";

          switch (event.payload) {
            case "reveal":
              showTransientToast("항목 위치를 열 수 없습니다.", { tone: "error" });
              break;
            case "terminal":
              showTransientToast("터미널을 열 수 없습니다.", { tone: "error" });
              break;
            case "calculate-size":
              showTransientToast("폴더 용량을 계산하지 못했습니다.", { tone: "error" });
              break;
            case "copy-path":
              showTransientToast("클립보드를 사용할 수 없습니다.", { tone: "error" });
              break;
            case "create-zip":
            case "create-distribution-zip":
              if (message.startsWith("Archive creation was canceled.")) {
                showTransientToast("압축을 취소했습니다.", { tone: "warning" });
                break;
              }
              showTransientToast("압축 작업을 완료하지 못했습니다.", { tone: "error" });
              break;
            case "extract-zip":
              showTransientToast("압축 작업을 완료하지 못했습니다.", { tone: "error" });
              break;
            case "normalize-filename-nfc":
              showTransientToast("파일명을 NFC로 변환하지 못했습니다.", { tone: "error" });
              break;
            default:
              showTransientToast("작업을 완료하지 못했습니다.", { tone: "error" });
              break;
          }
        }
      });

      // 등록이 끝나기 전에 언마운트되었다면 즉시 해제해 리스너 누수를 막는다
      if (!isMounted) {
        unlisten();
      }

      return unlisten;
    };

    let cleanup: (() => void) | undefined;
    void attachListener().then((unlisten) => {
      cleanup = unlisten;
    });

    return () => {
      isMounted = false;
      cleanup?.();
    };
  }, [fs]);

  return null;
};
