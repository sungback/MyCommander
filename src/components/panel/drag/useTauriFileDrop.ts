// 앱 밖에서 끌어온 파일 받기. dragDropEnabled 창은 DOM drop 대신 Tauri 이벤트로 경로를 준다.
import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useDragStore } from "../../../store/dragStore";
import type { PanelId } from "../../../types/file";

interface UseTauriFileDropOptions {
  accessPath: string;
  panelId: PanelId;
  handleDraggedCopy: (
    paths: string[],
    targetPath: string,
    targetPanelId: PanelId
  ) => Promise<boolean>;
}

/** 이 패널 위에 놓인 외부 파일을 패널의 접근 경로로 복사한다. */
export const useTauriFileDrop = ({
  accessPath,
  panelId,
  handleDraggedCopy,
}: UseTauriFileDropOptions) => {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const subscribe = async () => {
      const stop = await getCurrentWebview().onDragDropEvent(({ payload }) => {
        // 앱에서 끌어낸 파일이 다시 놓인 경우는 내부 드래그가 처리한다.
        if (payload.type !== "drop" || useDragStore.getState().dragInfo) return;

        // Windows만 물리 픽셀로 알려 준다. macOS·Linux 좌표는 이미 화면(CSS) 단위다.
        const scale = navigator.userAgent.includes("Windows") ? window.devicePixelRatio : 1;
        const target = document.elementFromPoint(
          payload.position.x / scale,
          payload.position.y / scale
        );
        if (target?.closest<HTMLElement>("[data-panel-id]")?.dataset.panelId !== panelId) return;

        handleDraggedCopy(payload.paths, accessPath, panelId).catch((error) => {
          console.error("Failed to copy external files:", error);
        });
      });
      if (disposed) stop();
      else unlisten = stop;
    };

    // Tauri 밖(npm run dev, 테스트)에는 webview가 없으므로 구독하지 않는다.
    subscribe().catch((error) => console.warn("File drop is unavailable:", error));

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [accessPath, panelId, handleDraggedCopy]);
};
