// 파일 목록에서 폴더를 제자리 펼쳐 하위 항목을 보여 주는 기능의 상태(펼친 경로·하위 항목 캐시)와 갱신을 관리한다.
import { useEffect, useRef, useState } from "react";
import type { DirectorySizeStatus, FileEntry, PanelId } from "../../types/file";
import type { DirectorySizeEstimate } from "../../hooks/tauriCommands/fileCommands";
import { showTransientToast } from "../../store/toastStore";

interface UseExpandedDirectoriesProps {
  currentPath: string;
  expandedChildrenVersion: number;
  files: FileEntry[];
  estimateDirSize: (
    path: string,
    options?: { maxDepth?: number; maxEntries?: number }
  ) => Promise<DirectorySizeEstimate>;
  listDirectory: (path: string, showHiddenFiles: boolean) => Promise<FileEntry[]>;
  panelId: PanelId;
  refreshKey: number;
  showHiddenFiles: boolean;
  setCursorIndex: (index: number) => void;
  setEntrySizeStatus: (
    panel: PanelId,
    path: string,
    status: DirectorySizeStatus
  ) => void;
  updateEntrySizeEstimate: (
    panel: PanelId,
    path: string,
    size: number,
    status: Extract<DirectorySizeStatus, "estimated" | "partial">
  ) => void;
  focusContainer: () => void;
}

// 하위 목록의 ".." 항목은 펼침 미리보기에 필요 없다.
const filterParentEntry = (entries: FileEntry[]) =>
  entries.filter((entry) => entry.name !== "..");

/** 펼친 폴더 상태를 제공한다. 새로고침·파일 변경 시 펼친 폴더의 하위 항목을 다시 읽는다. */
export const useExpandedDirectories = ({
  currentPath,
  expandedChildrenVersion,
  files,
  estimateDirSize,
  listDirectory,
  panelId,
  refreshKey,
  showHiddenFiles,
  setCursorIndex,
  setEntrySizeStatus,
  updateEntrySizeEstimate,
  focusContainer,
}: UseExpandedDirectoriesProps) => {
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [childEntriesByPath, setChildEntriesByPath] = useState<
    Record<string, FileEntry[]>
  >({});
  // 비동기 갱신 콜백이 최신 펼침 상태를 읽도록 state와 동기화해 두는 ref.
  const expandedPathsRef = useRef<Set<string>>(new Set());

  // 폴더를 옮기거나 숨김 파일 표시가 바뀌면 이전 펼침 상태와 캐시는 의미가 없어 비운다.
  useEffect(() => {
    setExpandedPaths(new Set());
    expandedPathsRef.current = new Set();
    setChildEntriesByPath({});
  }, [currentPath, showHiddenFiles]);

  useEffect(() => {
    expandedPathsRef.current = expandedPaths;
  }, [expandedPaths]);

  useEffect(() => {
    const expandedPathsToRefresh = [...expandedPathsRef.current];

    if (expandedPathsToRefresh.length === 0) {
      return;
    }

    let cancelled = false;

    const refreshExpandedDirectories = async () => {
      const results = await Promise.all(
        expandedPathsToRefresh.map(async (path) => {
          try {
            const children = await listDirectory(path, showHiddenFiles);
            return {
              path,
              children: filterParentEntry(children),
            };
          } catch (error) {
            console.error(`Failed to refresh child entries for ${path}:`, error);
            return {
              path,
              children: null as FileEntry[] | null,
            };
          }
        })
      );

      if (cancelled) {
        return;
      }

      // 다시 읽기에 실패한 폴더(삭제·권한 상실 등)는 펼침 상태와 캐시에서 제거한다.
      const nextExpandedPaths = new Set(expandedPathsRef.current);
      for (const result of results) {
        if (result.children === null) {
          nextExpandedPaths.delete(result.path);
        }
      }

      expandedPathsRef.current = nextExpandedPaths;
      setExpandedPaths(nextExpandedPaths);
      setChildEntriesByPath((current) => {
        const next = { ...current };

        for (const result of results) {
          if (result.children === null) {
            delete next[result.path];
            continue;
          }

          next[result.path] = result.children;
        }

        return next;
      });
    };

    void refreshExpandedDirectories();

    return () => {
      cancelled = true;
    };
  }, [currentPath, expandedChildrenVersion, files, listDirectory, refreshKey, showHiddenFiles]);

  // 펼친 항목의 크기가 비어 있을 때 빠른 추정값으로 채운다.
  const estimateDirectorySize = (path: string, message: string) => {
    setEntrySizeStatus(panelId, path, "estimating");
    estimateDirSize(path, { maxDepth: 1, maxEntries: 200 })
      .then((estimate) =>
        updateEntrySizeEstimate(
          panelId,
          path,
          estimate.size,
          "estimated"
        )
      )
      .catch((error) => {
        setEntrySizeStatus(panelId, path, "error");
        console.error(message, error);
      });
  };

  const toggleExpanded = async (rowIndex: number, entry: FileEntry) => {
    if (entry.kind !== "directory" || entry.name === "..") return;

    setCursorIndex(rowIndex);
    focusContainer();

    if (expandedPaths.has(entry.path)) {
      setExpandedPaths((current) => {
        const next = new Set(current);
        next.delete(entry.path);
        return next;
      });
      return;
    }

    // 하위 목록은 처음 펼칠 때만 읽는다. 이후 갱신은 위의 새로고침 effect가 맡는다.
    if (!childEntriesByPath[entry.path]) {
      try {
        const children = await listDirectory(entry.path, showHiddenFiles);
        const validChildren = filterParentEntry(children);
        setChildEntriesByPath((current) => ({
          ...current,
          [entry.path]: validChildren,
        }));

        validChildren.forEach((child) => {
          if (
            child.kind === "directory" &&
            (child.size === undefined || child.size === null)
          ) {
            estimateDirectorySize(
              child.path,
              "Failed to estimate child dir size:"
            );
          }
        });
      } catch (error) {
        console.error(`Failed to preview child entries for ${entry.path}:`, error);
        showTransientToast(`폴더를 열 수 없습니다: ${entry.name}`, {
          tone: "error",
          durationMs: 2500,
        });
        return; // 읽기 실패 시 펼치지 않는다.
      }
    }

    if (entry.size === undefined || entry.size === null) {
      estimateDirectorySize(entry.path, "Failed to estimate dir size:");
    }

    setExpandedPaths((current) => {
      const next = new Set(current);
      next.add(entry.path);
      return next;
    });
  };

  return {
    childEntriesByPath,
    expandedPaths,
    toggleExpanded,
  };
};
