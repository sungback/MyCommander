import { useEffect, useRef, useState } from "react";
import { useDragStore } from "../../store/dragStore";
import { useFavoriteStore } from "../../store/favoriteStore";
import { showTransientToast } from "../../store/toastStore";

// 렌더마다 새 배열을 만들면 마우스 이벤트를 매번 다시 등록하게 되므로 하나를 함께 쓴다.
const NO_DIRECTORY_PATHS: string[] = [];

/**
 * 패널 파일을 즐겨찾기 영역으로 끌어다 놓아 폴더를 추가하는 훅.
 * HTML5 drag 이벤트가 아니라 dragStore와 document 마우스 이벤트로 위치를 판별한다.
 */
export const useFavoritesPanelDrop = () => {
  const addFavorite = useFavoriteStore((s) => s.addFavorite);
  const dragInfo = useDragStore((s) => s.dragInfo);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const isDraggedFolderOverPanelRef = useRef(false);
  const [isDraggedFolderOverPanel, setIsDraggedFolderOverPanel] = useState(false);

  const draggedDirectoryPaths = dragInfo?.directoryPaths ?? NO_DIRECTORY_PATHS;
  // 폴더가 하나라도 있어야 추가 가능. 파일만 끌면 거부 표시를 한다.
  const canDropDraggedFolders = dragInfo !== null && draggedDirectoryPaths.length > 0;
  const isInvalidExternalDrop = dragInfo !== null && draggedDirectoryPaths.length === 0;

  useEffect(() => {
    if (!dragInfo) {
      isDraggedFolderOverPanelRef.current = false;
      setIsDraggedFolderOverPanel(false);
      return;
    }

    const updateHoverState = (isOver: boolean) => {
      isDraggedFolderOverPanelRef.current = isOver;
      setIsDraggedFolderOverPanel((current) => (current === isOver ? current : isOver));
    };

    const isPointerInsidePanel = (clientX: number, clientY: number) => {
      const panelElement = panelRef.current;
      if (!panelElement) {
        return false;
      }

      const rect = panelElement.getBoundingClientRect();
      return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      );
    };

    const handleMouseMove = (event: MouseEvent) => {
      // 즐겨찾기 목록 내부 순서 변경 드래그는 폴더 추가로 처리하지 않는다
      if (dragIdRef.current) {
        return;
      }

      updateHoverState(isPointerInsidePanel(event.clientX, event.clientY));
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (dragIdRef.current) {
        return;
      }

      const isPointerInside = isPointerInsidePanel(event.clientX, event.clientY);
      updateHoverState(false);

      if (!isPointerInside) {
        return;
      }

      if (!canDropDraggedFolders) {
        showTransientToast("폴더만 즐겨찾기에 추가할 수 있습니다.", {
          durationMs: 1800,
          tone: "warning",
        });
        return;
      }

      // 이미 등록된 경로는 제외한다. 최신 목록이 필요하므로 getState()로 읽는다.
      const existingPaths = new Set(
        useFavoriteStore.getState().favorites.map((favorite) => favorite.path)
      );
      const uniquePaths = Array.from(new Set(draggedDirectoryPaths)).filter(
        (path) => !existingPaths.has(path)
      );

      if (uniquePaths.length === 0) {
        showTransientToast("이미 즐겨찾기에 등록된 폴더입니다.", {
          durationMs: 1800,
          tone: "warning",
        });
        return;
      }

      uniquePaths.forEach((path) => addFavorite(path));
      showTransientToast(
        uniquePaths.length === 1
          ? "즐겨찾기에 폴더를 추가했습니다."
          : `즐겨찾기에 폴더 ${uniquePaths.length}개를 추가했습니다.`,
        { durationMs: 1800, tone: "success" }
      );
    };

    document.addEventListener("mousemove", handleMouseMove);
    // capture 단계로 등록해 다른 요소가 mouseup을 막기 전에 받는다
    document.addEventListener("mouseup", handleMouseUp, true);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp, true);
    };
  }, [addFavorite, canDropDraggedFolders, dragInfo, draggedDirectoryPaths]);

  return {
    panelRef,
    dragIdRef,
    isDraggedFolderOverPanel,
    canDropDraggedFolders,
    isInvalidExternalDrop,
  };
};
