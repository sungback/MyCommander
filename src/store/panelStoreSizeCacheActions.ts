import { flushSizeUpdates } from "./sizeUpdateBatch";
import {
  collectEntrySizeInvalidationPaths,
  collectNoiseFilteredSizeStalePaths,
  invalidateEntrySizesAcrossPanels,
  updateEntrySizeAcrossPanels,
} from "./panelStoreReducers";
import {
  dropPendingPersistentSizeCacheUpserts,
  queuePersistentSizeCacheDelete,
  queuePersistentSizeCacheUpsert,
} from "./directorySizeCachePersistence";
import {
  normalizePathKey,
} from "../utils/panelHelpers";
import {
  getSizeScannedAt,
  isConfirmedSizeStatus,
  shouldCacheSizeStatus,
  toHydratedStatus,
  recordSizeScannedAt,
  recordSizeChange,
} from "./panelStoreFileHelpers";

import type {
  PanelStoreActions,
  PanelStoreSet,
} from "./panelStoreActionTypes";

type SizeCacheActions = Pick<
  PanelStoreActions,
  "hydrateEntrySizesFromCache" | "markEntrySizesStale" | "invalidateEntrySizes"
>;

export const createPanelStoreSizeCacheActions = (set: PanelStoreSet): SizeCacheActions => ({
  hydrateEntrySizesFromCache: (entries) =>
    set((state) => {
      if (entries.length === 0) {
        return state;
      }

      let leftPanel = state.leftPanel;
      let rightPanel = state.rightPanel;
      let changedSizeCache = false;
      let changedStatusCache = false;
      let changedStaleCache = false;
      const nextSizeCache = { ...state.sizeCache };
      const nextStatusCache = { ...state.sizeStatusCache };
      const nextStaleCache = { ...state.sizeCacheStale };

      for (const entry of entries) {
        const normalizedPath = normalizePathKey(entry.path);
        const existingStatus = state.sizeStatusCache[normalizedPath];
        // 복원한 신선한 정확한 값은 같은 세션에서 먼저 계산된 추정값보다 우선한다.
        const restoredExactBeatsEstimate =
          isConfirmedSizeStatus(entry.status) &&
          !entry.isStale &&
          existingStatus === "estimated";
        const existingFreshStable =
          shouldCacheSizeStatus(existingStatus) &&
          !state.sizeCacheStale[normalizedPath];

        if (existingFreshStable && !restoredExactBeatsEstimate) {
          continue;
        }

        if (restoredExactBeatsEstimate) {
          dropPendingPersistentSizeCacheUpserts([normalizedPath]);
        }

        if (entry.scannedAt !== undefined) {
          recordSizeScannedAt(entry.path, entry.scannedAt);
        }

        const status = toHydratedStatus(entry.status, entry.isStale, entry.path);
        const nextPanels = updateEntrySizeAcrossPanels(
          leftPanel,
          rightPanel,
          normalizedPath,
          entry.size,
          status
        );
        leftPanel = nextPanels.leftPanel;
        rightPanel = nextPanels.rightPanel;

        if (nextSizeCache[normalizedPath] !== entry.size) {
          nextSizeCache[normalizedPath] = entry.size;
          changedSizeCache = true;
        }

        if (nextStatusCache[normalizedPath] !== status) {
          nextStatusCache[normalizedPath] = status;
          changedStatusCache = true;
        }

        if (nextStaleCache[normalizedPath] !== entry.isStale) {
          nextStaleCache[normalizedPath] = entry.isStale;
          changedStaleCache = true;
        }
      }

      if (
        !changedSizeCache &&
        !changedStatusCache &&
        !changedStaleCache &&
        leftPanel === state.leftPanel &&
        rightPanel === state.rightPanel
      ) {
        return state;
      }

      return {
        ...(changedSizeCache ? { sizeCache: nextSizeCache } : {}),
        ...(changedStatusCache ? { sizeStatusCache: nextStatusCache } : {}),
        ...(changedStaleCache ? { sizeCacheStale: nextStaleCache } : {}),
        leftPanel,
        rightPanel,
      };
    }),

  // 외부 파일 변경 감시용: 표시 중인 크기는 유지하고 stale로만 표시해 백그라운드에서 다시 계산한다.
  // 노이즈 디렉터리(node_modules, target 등) 안의 변경은 상위 폴더 크기에 반영하지 않는다.
  markEntrySizesStale: (paths) => {
    // 모아 둔 계산 결과가 이 변경 뒤에 반영되면 낡은 값이 최신처럼 보이므로 먼저 반영한다.
    flushSizeUpdates();
    set((state) => {
      let nextStaleCache: Record<string, boolean> | null = null;

      for (const path of collectNoiseFilteredSizeStalePaths(paths)) {
        // 이미 stale이어도 변경 시각은 남겨 진행 중인 스캔 결과가 stale을 지우지 못하게 한다.
        recordSizeChange(path);
        const cachedSize = state.sizeCache[path];
        if (cachedSize === undefined || state.sizeCacheStale[path]) {
          continue;
        }

        nextStaleCache ??= { ...state.sizeCacheStale };
        nextStaleCache[path] = true;

        // 다시 계산하기 전에 앱을 끄면 디스크 캐시의 정확한 값이 다음 실행에 그대로 살아나므로 추정값으로 낮춰 둔다.
        // 계산 시각은 원래 값을 유지한다(진행 중인 스캔의 하위 폴더 결과가 이 기록에 막히지 않게).
        if (isConfirmedSizeStatus(state.sizeStatusCache[path])) {
          queuePersistentSizeCacheUpsert({
            path,
            size: cachedSize,
            status: "estimated",
            scannedAt: getSizeScannedAt(path) ?? Date.now(),
          });
        }
      }

      return nextStaleCache ? { sizeCacheStale: nextStaleCache } : state;
    });
  },

  invalidateEntrySizes: (paths) => {
    flushSizeUpdates();
    set((state) => {
      const invalidatedPaths = collectEntrySizeInvalidationPaths(paths);
      queuePersistentSizeCacheDelete(invalidatedPaths);

      const nextState = invalidateEntrySizesAcrossPanels(
        state.leftPanel,
        state.rightPanel,
        state.sizeCache,
        state.sizeStatusCache,
        paths
      );

      const nextStaleCache = { ...state.sizeCacheStale };
      let changedStaleCache = false;
      for (const path of invalidatedPaths) {
        if (nextStaleCache[path] !== undefined) {
          delete nextStaleCache[path];
          changedStaleCache = true;
        }
      }

      if (!nextState) {
        return changedStaleCache ? { sizeCacheStale: nextStaleCache } : state;
      }

      return {
        ...nextState,
        ...(changedStaleCache ? { sizeCacheStale: nextStaleCache } : {}),
      };
    });
  },
});
