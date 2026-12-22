// ZIP 미리보기에서 고른 항목을 반대 패널 폴더에 푸는 흐름.
import { useFileSystem } from "../../../hooks/useFileSystem";
import { useDialogStore } from "../../../store/dialogStore";
import { refreshPanelsForDirectories } from "../../../store/panelRefresh";
import { usePanelStore } from "../../../store/panelStore";
import { showTransientToast } from "../../../store/toastStore";
import type { ZipEntrySelection } from "../../../types/zipPreview";
import { coalescePanelPath } from "../../../utils/path";
import { getFileName } from "./quickPreviewLoader";

export const useZipExtraction = (filePath: string) => {
  const fs = useFileSystem();

  return async (entries: ZipEntrySelection[]) => {
    const sourcePanelId = useDialogStore.getState().dialogTarget?.panelId;
    if (!sourcePanelId) return;

    const state = usePanelStore.getState();
    const target = sourcePanelId === "left" ? state.rightPanel : state.leftPanel;
    const targetDir = coalescePanelPath(target.resolvedPath, target.currentPath);

    try {
      const outputDir = await fs.extractZipEntries(filePath, targetDir, entries);
      refreshPanelsForDirectories([targetDir], "file-operation");
      showTransientToast(`"${getFileName(outputDir)}" 폴더에 풀었습니다.`, {
        tone: "success",
        durationMs: 3000,
      });
      // 푸는 동안 다른 대화상자를 열었다면 닫지 않는다.
      const dialog = useDialogStore.getState();
      if (dialog.openDialog === "preview" && dialog.dialogTarget?.path === filePath) {
        dialog.closeDialog();
      }
    } catch (error) {
      console.error("Failed to extract ZIP entries:", error);
      showTransientToast(`압축을 풀지 못했습니다: ${String(error)}`, {
        tone: "error",
        durationMs: 6000,
      });
    }
  };
};
