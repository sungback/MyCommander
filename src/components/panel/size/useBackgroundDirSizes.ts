// 패널 폴더의 하위 폴더 크기를 백그라운드로 채운다: 먼저 빠른 추정, 이어서 조건이 맞으면 정확 계산(진행 이벤트 포함).
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useFileSystem } from "../../../hooks/useFileSystem";
import { recordScannedChildSizes } from "../../../store/scannedChildSizes";
import type { DirectorySizeProgressEvent } from "../../../hooks/tauriCommands/fileCommands";
import type {
  ConfirmedDirectorySizeStatus,
  DirectorySizeStatus,
  FileEntry,
  PanelId,
} from "../../../types/file";
import {
  hasRequestedStorageKind,
  markStorageKindRequested,
  recordStorageKind,
} from "./storageClassification";
import {
  MAX_BACKGROUND_DIR_SIZE_WORKERS,
  MAX_BACKGROUND_EXACT_WORKERS,
  createScheduler,
  getAutomaticEstimateOptions,
  getExactAttemptKey,
  isLikelyCloudStoragePath,
  shouldAutoScanExactSizes,
  shouldQueueExactBackgroundScan,
  type BackgroundSizeScheduler,
} from "./backgroundDirSizeHelpers";

interface UseBackgroundDirSizesProps {
  activeTabId: string;
  currentPath: string;
  files: FileEntry[];
  lastUpdated: number;
  panelId: PanelId;
  sizeCacheStale: Record<string, boolean>;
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
  updateEntrySize: (
    panel: PanelId,
    path: string,
    size: number,
    scanStartedAt?: number,
    status?: ConfirmedDirectorySizeStatus
  ) => void;
  updateEntrySizeProgress: (
    panel: PanelId,
    path: string,
    size: number
  ) => void;
}

// 파일 변경으로 stale이 된 폴더를 다시 정확 계산하기까지 두는 최소 간격
const EXACT_RESCAN_COOLDOWN_MS = 30_000;

// 같은 경로의 진행 중인 스캔에 합류했다면 결과는 요청보다 먼저 시작된 스캔에서 나온다.
// 더 이른 시작 시각을 써야 그 사이의 파일 변경을 놓치지 않는다.
const getEffectiveScanStartedAt = (requestedAt: number, startedAtMs: unknown) =>
  typeof startedAtMs === "number" && Number.isFinite(startedAtMs)
    ? Math.min(requestedAt, startedAtMs)
    : requestedAt;

/** 크기가 비었거나 오래된 하위 폴더를 워커 수 제한 아래에서 추정·정확 계산하고 패널 상태에 반영한다. */
export const useBackgroundDirSizes = ({
  activeTabId,
  currentPath,
  files,
  lastUpdated,
  panelId,
  sizeCacheStale,
  setEntrySizeStatus,
  updateEntrySizeEstimate,
  updateEntrySize,
  updateEntrySizeProgress,
}: UseBackgroundDirSizesProps) => {
  const fs = useFileSystem();
  const { cancelDirSizeScan } = fs;
  // 스캔 ID 중복을 피하기 위한 일련번호(패널·시각과 함께 사용).
  const scanCounterRef = useRef(0);
  // 이미 정확 계산을 시도한 항목 키. 같은 상태로 반복 스캔하지 않게 한다(경로·탭이 바뀌면 초기화).
  const attemptedExactKeysRef = useRef(new Set<string>());
  // 경로별 마지막 정확 계산 완료 시각. stale 재스캔 쿨다운 계산에 쓴다.
  const lastExactFinishedAtRef = useRef(new Map<string, number>());
  // 값 자체는 쓰지 않고, 증가시켜 정확 계산 effect를 다시 실행시키는 트리거.
  const [rescanTick, setRescanTick] = useState(0);
  const backgroundSchedulerRef = useRef<BackgroundSizeScheduler>(
    createScheduler()
  );

  useEffect(() => {
    attemptedExactKeysRef.current = new Set();
  }, [activeTabId, currentPath, panelId]);

  useEffect(() => {
    const previousScheduler = backgroundSchedulerRef.current;
    for (const scanId of previousScheduler.activeExactScans.keys()) {
      void cancelDirSizeScan(scanId);
    }

    backgroundSchedulerRef.current = createScheduler();
    // lastUpdated(파일 변경 감시)로는 진행 중인 스캔을 취소하지 않는다. 경로·탭이 바뀔 때만 초기화한다.
  }, [activeTabId, cancelDirSizeScan, currentPath, panelId]);

  useEffect(() => {
    // 패널이 새로고침되면 완료/실패로 기록된 항목을 다시 시도할 수 있게 한다. 진행 중인 스캔은 유지한다.
    const scheduler = backgroundSchedulerRef.current;
    scheduler.settledPaths.clear();
    scheduler.settledExactPaths.clear();
  }, [activeTabId, currentPath, lastUpdated, panelId]);

  useEffect(() => {
    // 이름만 클라우드처럼 보이는 경로는 실제 저장소 종류를 확인해, 일반 로컬 폴더면 자동 정확 계산을 허용한다.
    const candidates = [
      currentPath,
      ...files
        .filter((entry) => entry.kind === "directory" && entry.name !== "..")
        .map((entry) => entry.path),
    ].filter(
      (path) =>
        path.startsWith("/") &&
        isLikelyCloudStoragePath(path) &&
        !hasRequestedStorageKind(path)
    );

    if (candidates.length === 0) {
      return;
    }

    const uniqueCandidates = Array.from(new Set(candidates));
    for (const path of uniqueCandidates) {
      markStorageKindRequested(path);
    }

    let disposed = false;
    void fs
      .classifyStoragePaths(uniqueCandidates)
      .then((kinds) => {
        let changed = false;
        kinds.forEach((kind, index) => {
          if (recordStorageKind(uniqueCandidates[index], kind)) {
            changed = true;
          }
        });

        if (changed && !disposed) {
          setRescanTick((tick) => tick + 1);
        }
      })
      .catch((error) => {
        console.error("Failed to classify storage paths:", error);
      });

    return () => {
      disposed = true;
    };
  }, [currentPath, files, fs]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    // 이 훅이 시작한 스캔(activeExactScans에 등록된 scanId·경로)의 진행값만 반영한다.
    void listen<DirectorySizeProgressEvent>("dir-size-progress", (event) => {
      if (disposed || event.payload.completed) {
        return;
      }

      const scheduler = backgroundSchedulerRef.current;
      const path = scheduler.activeExactScans.get(event.payload.scanId);
      if (!path || path !== event.payload.path) {
        return;
      }

      updateEntrySizeProgress(panelId, path, event.payload.size);
    }).then((unsubscribe) => {
      if (disposed) {
        unsubscribe();
      } else {
        unlisten = unsubscribe;
      }
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [panelId, updateEntrySizeProgress]);

  useEffect(() => {
    const scheduler = backgroundSchedulerRef.current;
    // 1단계: 크기가 아직 없는 폴더를 빠르게 추정한다.
    const estimateOptions = getAutomaticEstimateOptions(currentPath);
    const pendingDirectories = files.filter(
      (entry) =>
        entry.kind === "directory" &&
        entry.name !== ".." &&
        (entry.size === undefined || entry.size === null) &&
        !scheduler.queuedPaths.has(entry.path) &&
        !scheduler.settledPaths.has(entry.path)
    );

    if (pendingDirectories.length === 0) {
      return;
    }

    const drainQueue = () => {
      while (
        scheduler.activeCount < MAX_BACKGROUND_DIR_SIZE_WORKERS &&
        scheduler.queue.length > 0
      ) {
        const entry = scheduler.queue.shift();
        if (!entry) {
          return;
        }

        scheduler.activeCount += 1;
        setEntrySizeStatus(panelId, entry.path, "estimating");

        void fs
          .estimateDirSize(entry.path, estimateOptions)
          .then((estimate) => {
            if (backgroundSchedulerRef.current !== scheduler) {
              return;
            }

            scheduler.settledPaths.add(entry.path);
            updateEntrySizeEstimate(
              panelId,
              entry.path,
              estimate.size,
              "estimated"
            );
          })
          .catch((error) => {
            if (backgroundSchedulerRef.current !== scheduler) {
              return;
            }

            scheduler.settledPaths.add(entry.path);
            setEntrySizeStatus(panelId, entry.path, "error");
            console.error(
              `Failed to estimate background dir size for ${entry.path}:`,
              error
            );
          })
          .finally(() => {
            scheduler.queuedPaths.delete(entry.path);
            scheduler.activeCount -= 1;

            if (backgroundSchedulerRef.current === scheduler) {
              drainQueue();
            }
          });
      }
    };

    for (const entry of pendingDirectories) {
      scheduler.queue.push({ path: entry.path });
      scheduler.queuedPaths.add(entry.path);
    }

    drainQueue();
  }, [
    currentPath,
    files,
    fs,
    lastUpdated,
    panelId,
    setEntrySizeStatus,
    updateEntrySizeEstimate,
  ]);

  useEffect(() => {
    // 2단계: 자동 계산이 허용된 경로에서만 정확 계산을 큐에 넣는다.
    if (!shouldAutoScanExactSizes(currentPath)) {
      return;
    }

    const scheduler = backgroundSchedulerRef.current;
    const isStale = (path: string) => Boolean(sizeCacheStale[path.normalize("NFC")]);
    const now = Date.now();
    let nextRetryDelay: number | null = null;
    const pendingDirectories = files.filter(
      (entry) => {
        const stale = isStale(entry.path);
        const attemptKey = getExactAttemptKey(entry, stale);
        const shouldQueue =
          shouldQueueExactBackgroundScan(entry, stale) &&
          !scheduler.queuedExactPaths.has(entry.path) &&
          !attemptedExactKeysRef.current.has(attemptKey) &&
          !scheduler.settledExactPaths.has(entry.path);
        if (!shouldQueue) {
          return false;
        }

        const finishedAt = lastExactFinishedAtRef.current.get(entry.path);
        if (stale && finishedAt !== undefined) {
          const remaining = finishedAt + EXACT_RESCAN_COOLDOWN_MS - now;
          if (remaining > 0) {
            nextRetryDelay =
              nextRetryDelay === null ? remaining : Math.min(nextRetryDelay, remaining);
            return false;
          }
        }

        return true;
      }
    );

    const retryTimer =
      nextRetryDelay === null
        ? undefined
        : window.setTimeout(() => setRescanTick((tick) => tick + 1), nextRetryDelay);
    const cancelRetryTimer = () => {
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };

    if (pendingDirectories.length === 0) {
      return cancelRetryTimer;
    }

    const drainExactQueue = () => {
      while (
        scheduler.activeExactCount < MAX_BACKGROUND_EXACT_WORKERS &&
        scheduler.exactQueue.length > 0
      ) {
        const queuedEntry = scheduler.exactQueue.shift();
        if (!queuedEntry) {
          return;
        }

        scheduler.activeExactCount += 1;
        const scanId = `${panelId}-${Date.now()}-${scanCounterRef.current++}`;
        scheduler.activeExactScans.set(scanId, queuedEntry.path);
        setEntrySizeStatus(panelId, queuedEntry.path, "calculating");
        const scanStartedAt = Date.now();

        void fs
          .scanDirSize(queuedEntry.path, scanId)
          .then((result) => {
            // 하위 폴더 결과는 사용자가 다른 폴더로 옮겨 가도 유효하므로 먼저 반영한다.
            recordScannedChildSizes(result, queuedEntry.path, { batched: true });
            if (backgroundSchedulerRef.current !== scheduler) {
              return;
            }

            lastExactFinishedAtRef.current.set(queuedEntry.path, Date.now());
            // 부분 결과는 settled로 기록해 같은 새로고침 주기에서 반복 스캔하지 않는다.
            if (result.isPartial) {
              scheduler.settledExactPaths.add(queuedEntry.path);
              updateEntrySizeEstimate(panelId, queuedEntry.path, result.size, "partial");
            } else {
              updateEntrySize(
                panelId,
                queuedEntry.path,
                result.size,
                getEffectiveScanStartedAt(scanStartedAt, result.startedAtMs),
                // 권한으로 못 읽은 항목이 있으면 하한값(limited)으로 확정한다.
                result.inaccessibleCount > 0 ? "limited" : "exact"
              );
              // 이후 파일 변경으로 다시 stale이 되면 재스캔할 수 있도록 시도 기록을 비운다.
              attemptedExactKeysRef.current.delete(queuedEntry.attemptKey);
            }
          })
          .catch((error) => {
            if (backgroundSchedulerRef.current !== scheduler) {
              return;
            }

            scheduler.settledExactPaths.add(queuedEntry.path);
            setEntrySizeStatus(panelId, queuedEntry.path, "error");
            console.error(
              `Failed to scan background dir size for ${queuedEntry.path}:`,
              error
            );
          })
          .finally(() => {
            scheduler.activeExactScans.delete(scanId);
            scheduler.queuedExactPaths.delete(queuedEntry.path);
            scheduler.activeExactCount -= 1;

            if (backgroundSchedulerRef.current === scheduler) {
              drainExactQueue();
            }
          });
      }
    };

    for (const entry of pendingDirectories) {
      const stale = isStale(entry.path);
      const attemptKey = getExactAttemptKey(entry, stale);
      scheduler.exactQueue.push({ attemptKey, path: entry.path });
      scheduler.queuedExactPaths.add(entry.path);
      attemptedExactKeysRef.current.add(attemptKey);
    }

    drainExactQueue();

    return cancelRetryTimer;
  }, [
    currentPath,
    files,
    fs,
    lastUpdated,
    panelId,
    rescanTick,
    sizeCacheStale,
    setEntrySizeStatus,
    updateEntrySize,
    updateEntrySizeEstimate,
  ]);
};
