// 백엔드 파일 감시 대상을 패널 경로에 맞추고, filesystem-changed 이벤트를 모아 영향 받은 패널만 갱신한다.
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef } from "react";
import { usePanelStore } from "../store/panelStore";
import {
  refreshPanelsForDirectories,
  refreshPanelsForEntryPaths,
} from "../store/panelRefresh";
import { collectWatchDirectories, updateWatchRoots } from "../store/panelWatch";
import { expireSizeVerificationOutside } from "../store/panelStoreFileHelpers";
import { useGitStatusStore } from "../store/gitStatusStore";
import { showTransientToast } from "../store/toastStore";
import { useFileSystem } from "./useFileSystem";
import { getPathDirectoryName, normalizePathForComparison } from "../utils/path";

// 짧은 시간에 몰려오는 변경 이벤트를 한 번의 갱신으로 합치는 대기 시간.
const REFRESH_DEBOUNCE_MS = 120;

interface FileSystemChangedPayload {
  directories?: string[];
  paths?: string[];
}

// 정렬해서 만든 서명으로 경로 순서만 바뀐 경우에는 감시 대상을 다시 보내지 않는다.
const buildWatchSignature = (paths: string[]) =>
  paths
    .map((path) => normalizePathForComparison(path))
    .sort()
    .join("|");

/** 양쪽 패널의 폴더 변경을 감시하고 변경 시 패널을 갱신한다. */
export const useDirectoryWatch = () => {
  const fs = useFileSystem();
  const leftPanel = usePanelStore((state) => state.leftPanel);
  const rightPanel = usePanelStore((state) => state.rightPanel);
  const panelDirectories = useMemo(
    () => collectWatchDirectories([leftPanel, rightPanel]),
    [leftPanel, rightPanel]
  );
  const panelSignature = useMemo(() => buildWatchSignature(panelDirectories), [panelDirectories]);
  const lastPanelSignatureRef = useRef<string | null>(null);
  // 패널이 떠난 최근 경로도 이어서 감시한다(그 안의 폴더 크기를 계속 믿을 수 있게).
  const watchRootsRef = useRef<string[]>([]);

  useEffect(() => {
    if (panelSignature === lastPanelSignatureRef.current) {
      return;
    }

    lastPanelSignatureRef.current = panelSignature;
    const watchRoots = updateWatchRoots(watchRootsRef.current, panelDirectories);
    watchRootsRef.current = watchRoots;
    // 감시 범위에서 빠진 경로의 크기는 그동안의 변경을 알 수 없으므로 다시 보일 때 재검증한다.
    expireSizeVerificationOutside(watchRoots);

    let cancelled = false;
    void fs.syncWatchedDirectories(watchRoots).catch((error) => {
      if (!cancelled) {
        console.error("Failed to sync watched directories:", error);
        showTransientToast("폴더 변경 감시를 갱신하지 못했습니다.", {
          tone: "warning",
          durationMs: 2500,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [fs, panelSignature, panelDirectories]);

  useEffect(() => {
    let isMounted = true;
    let refreshTimer: number | undefined;
    const pendingDirectories = new Set<string>();
    const pendingPaths = new Set<string>();

    const queueDirectory = (path: string) => {
      if (!path) {
        return;
      }
      pendingDirectories.add(path);
    };

    const queuePath = (path: string) => {
      if (!path) {
        return;
      }
      pendingPaths.add(path);
    };

    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) {
        window.clearTimeout(refreshTimer);
      }

      refreshTimer = window.setTimeout(() => {
        if (!isMounted || (pendingDirectories.size === 0 && pendingPaths.size === 0)) {
          return;
        }

        const paths = Array.from(pendingPaths);
        const directories = Array.from(pendingDirectories);
        pendingPaths.clear();
        pendingDirectories.clear();

        // 변경이 있으면 이전 git 상태 조회 실패 기록을 지워 다시 시도할 수 있게 한다.
        const { clearFailure } = useGitStatusStore.getState();
        for (const dir of directories) {
          clearFailure(dir);
        }

        if (paths.length > 0) {
          refreshPanelsForEntryPaths(paths, "filesystem-changed");
        }

        refreshPanelsForDirectories(directories, "filesystem-changed");
      }, REFRESH_DEBOUNCE_MS);
    };

    const attachListener = async () => {
      const unlisten = await listen<FileSystemChangedPayload>("filesystem-changed", (event) => {
        if (!isMounted) {
          return;
        }

        for (const directory of event.payload.directories ?? []) {
          queueDirectory(directory);
        }

        // 변경된 경로는 항목 자체와 자신·부모 폴더를 모두 갱신 대상으로 삼는다(폴더 항목의 이름·크기 표시가 부모 목록에 있기 때문).
        for (const changedPath of event.payload.paths ?? []) {
          queuePath(changedPath);
          queueDirectory(changedPath);
          queueDirectory(getPathDirectoryName(changedPath));
        }

        scheduleRefresh();
      });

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
      if (refreshTimer !== undefined) {
        window.clearTimeout(refreshTimer);
      }
      pendingPaths.clear();
      pendingDirectories.clear();
      cleanup?.();
    };
  }, []);

  // 언마운트 시 백엔드 감시를 모두 해제한다.
  useEffect(
    () => () => {
      void fs.syncWatchedDirectories([]).catch((error) => {
        console.error("Failed to clear watched directories:", error);
        showTransientToast("폴더 변경 감시를 정리하지 못했습니다.", {
          tone: "warning",
          durationMs: 2500,
        });
      });
    },
    [fs]
  );
};
