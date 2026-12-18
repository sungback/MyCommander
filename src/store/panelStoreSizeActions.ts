import { collectAncestorPaths, updateEntrySizeAcrossPanels, updateEntrySizeStatusAcrossPanels } from "./panelStoreReducers";
import { queuePersistentSizeCacheDelete } from "./directorySizeCachePersistence";
import type { PanelStoreActions, PanelStoreSet } from "./panelStoreActionTypes";
import { normalizePathKey } from "../utils/panelHelpers";
import type { DirectorySizeStatus } from "../types/file";
import { getSizeScannedAt, isConfirmedSizeStatus, shouldCacheSizeStatus, queueStableSizeCacheWrite, recordSizeScannedAt, hasSizeChangedSince, markSizeVerifiedThisSession, rememberSizeBaseline, takeSizeBaseline } from "./panelStoreFileHelpers";

import { copyForWrite, runWithSharedCopies, setSizeUpdateCommit } from "./sizeUpdateBatch";
import { createPanelStoreSizeCacheActions } from "./panelStoreSizeCacheActions";

type SizeActions = Pick<
  PanelStoreActions,
  | "invalidateEntrySizes"
  | "markEntrySizesStale"
  | "setEntrySizeStatus"
  | "updateEntrySize"
  | "updateEntrySizeEstimate"
  | "updateEntrySizeProgress"
  | "applyScannedChildSizes"
  | "hydrateEntrySizesFromCache"
>;

const assignEntry = <V>(record: Record<string, V>, key: string, value: V) => {
  const next = copyForWrite(record);
  next[key] = value;
  return next;
};

// 값이 이미 같으면 아무것도 바꾸지 않고(`{}`), 다르면 해당 필드만 새 객체로 담아 상태에 펼쳐 넣는다.
const withChangedEntry = <K extends string, V>(
  field: K,
  record: Record<string, V>,
  key: string,
  value: V
): { [P in K]?: Record<string, V> } =>
  record[key] === value ? {} : ({ [field]: assignEntry(record, key, value) } as {
    [P in K]?: Record<string, V>;
  });

const buildSizeActions = (set: PanelStoreSet): SizeActions => ({
  updateEntrySize: (_panel, path, size, scanStartedAt, status = "exact") => {
    // 스캔 도중 외부 변경이 감지됐다면 이 결과는 이미 낡았을 수 있으므로 디스크에 저장하지도, 이번 세션에 확인했다고 표시하지도 않는다.
    const changedDuringScan =
      scanStartedAt !== undefined && hasSizeChangedSince(path, scanStartedAt);
    if (changedDuringScan) {
      recordSizeScannedAt(path, scanStartedAt ?? Date.now());
    } else {
      queueStableSizeCacheWrite(path, size, status);
      markSizeVerifiedThisSession(path);
    }

    return set((state) => {
      const nextPanels = updateEntrySizeAcrossPanels(
        state.leftPanel,
        state.rightPanel,
        path,
        size,
        status
      );
      const cachedSize = state.sizeCache[nextPanels.normalizedPath];
      const cachedStatus = state.sizeStatusCache[nextPanels.normalizedPath];
      const cachedStale = state.sizeCacheStale[nextPanels.normalizedPath];
      // 이전에 exact였던 값이 달라졌다면 조상 폴더의 exact 캐시도 더 이상 믿을 수 없다.
      const baseline =
        takeSizeBaseline(path) ??
        (cachedSize === undefined
          ? undefined
          : {
              size: cachedSize,
              wasExact: isConfirmedSizeStatus(cachedStatus) || Boolean(cachedStale),
            });
      const staleAncestors =
        baseline?.wasExact && baseline.size !== size
          ? collectAncestorPaths(path).filter(
              (ancestor) =>
                isConfirmedSizeStatus(state.sizeStatusCache[ancestor]) &&
                state.sizeCache[ancestor] !== undefined
            )
          : [];

      if (
        staleAncestors.length === 0 &&
        cachedSize === size &&
        cachedStatus === status &&
        !cachedStale &&
        !changedDuringScan &&
        nextPanels.leftPanel === state.leftPanel &&
        nextPanels.rightPanel === state.rightPanel
      ) {
        return state;
      }

      let leftPanel = nextPanels.leftPanel;
      let rightPanel = nextPanels.rightPanel;
      const nextSizeStatusCache: Record<string, DirectorySizeStatus> = assignEntry(
        state.sizeStatusCache,
        nextPanels.normalizedPath,
        status
      );
      // 스캔 도중 외부 변경이 감지됐다면 이 결과는 이미 낡았을 수 있으므로 stale을 유지해 다시 계산한다.
      const nextSizeCacheStale = copyForWrite(state.sizeCacheStale);
      if (changedDuringScan || cachedStale) {
        nextSizeCacheStale[nextPanels.normalizedPath] = changedDuringScan;
      }

      for (const ancestor of staleAncestors) {
        const ancestorPanels = updateEntrySizeAcrossPanels(
          leftPanel,
          rightPanel,
          ancestor,
          state.sizeCache[ancestor],
          "estimated"
        );
        leftPanel = ancestorPanels.leftPanel;
        rightPanel = ancestorPanels.rightPanel;
        nextSizeStatusCache[ancestor] = "estimated";
        nextSizeCacheStale[ancestor] = true;
      }

      if (staleAncestors.length > 0) {
        queuePersistentSizeCacheDelete(staleAncestors);
      }

      return {
        sizeStatusCache: nextSizeStatusCache,
        sizeCacheStale: nextSizeCacheStale,
        ...withChangedEntry(
          "sizeCache",
          state.sizeCache,
          nextPanels.normalizedPath,
          size
        ),
        leftPanel,
        rightPanel,
      };
    });
  },

  updateEntrySizeEstimate: (_panel, path, size, status) => {
    takeSizeBaseline(path);

    return set((state) => {
      const key = normalizePathKey(path);
      const existingSize = state.sizeCache[key];
      const existingStatus = state.sizeStatusCache[key];
      // 이미 확인된 정확한 값을 빠른 추정값이 덮어쓰지 않는다(시작 직후 복원값과 추정이 경합할 수 있다).
      if (
        status === "estimated" &&
        existingSize !== undefined &&
        isConfirmedSizeStatus(existingStatus) &&
        !state.sizeCacheStale[key]
      ) {
        const restored = updateEntrySizeAcrossPanels(
          state.leftPanel,
          state.rightPanel,
          path,
          existingSize,
          existingStatus
        );

        return restored.leftPanel === state.leftPanel &&
          restored.rightPanel === state.rightPanel
          ? state
          : { leftPanel: restored.leftPanel, rightPanel: restored.rightPanel };
      }

      queueStableSizeCacheWrite(path, size, status);

      const nextPanels = updateEntrySizeAcrossPanels(
        state.leftPanel,
        state.rightPanel,
        path,
        size,
        status
      );
      const cachedSize = state.sizeCache[nextPanels.normalizedPath];
      const cachedStatus = state.sizeStatusCache[nextPanels.normalizedPath];
      const cachedStale = state.sizeCacheStale[nextPanels.normalizedPath];

      if (
        cachedSize === size &&
        cachedStatus === status &&
        !cachedStale &&
        nextPanels.leftPanel === state.leftPanel &&
        nextPanels.rightPanel === state.rightPanel
      ) {
        return state;
      }

      return {
        ...withChangedEntry(
          "sizeCache",
          state.sizeCache,
          nextPanels.normalizedPath,
          size
        ),
        ...withChangedEntry(
          "sizeStatusCache",
          state.sizeStatusCache,
          nextPanels.normalizedPath,
          status
        ),
        ...(cachedStale
          ? {
              sizeCacheStale: {
                ...state.sizeCacheStale,
                [nextPanels.normalizedPath]: false,
              },
            }
          : {}),
        leftPanel: nextPanels.leftPanel,
        rightPanel: nextPanels.rightPanel,
      };
    });
  },

  applyScannedChildSizes: (children, scanStartedAt) =>
    set((state) => {
      let leftPanel = state.leftPanel;
      let rightPanel = state.rightPanel;
      const nextSizeCache = copyForWrite(state.sizeCache);
      const nextStatusCache = copyForWrite(state.sizeStatusCache);
      const nextStaleCache = copyForWrite(state.sizeCacheStale);
      // 패널 목록 갱신은 화면에 있는 항목만 한다(하위 폴더 수 × 패널 항목 수만큼 순회하지 않게).
      // 펼친 트리의 하위 행은 sizeCache를 직접 읽으므로 캐시만 갱신하면 된다.
      const visibleEntryKeys = new Set(
        [leftPanel, rightPanel].flatMap((panel) =>
          panel.tabs.flatMap((tab) => tab.files.map((entry) => normalizePathKey(entry.path)))
        )
      );
      let changed = false;

      for (const child of children) {
        const key = normalizePathKey(child.path);
        // 이 스캔이 시작된 뒤에 끝난 다른 계산의 결과가 있으면 그 값이 더 최신이다.
        // 빠른 추정값이나 계산 중 표시는 정확 결과를 막지 않는다.
        const existingStatus = state.sizeStatusCache[key];
        const existingScannedAt = getSizeScannedAt(child.path);
        if (
          (isConfirmedSizeStatus(existingStatus) || existingStatus === "partial") &&
          existingScannedAt !== undefined &&
          existingScannedAt > scanStartedAt
        ) {
          continue;
        }

        const status = child.isPartial
          ? "partial"
          : child.inaccessibleCount > 0
            ? "limited"
            : "exact";
        // 스캔 도중 이 폴더 안에서 변경이 감지됐으면 값을 쓰되 stale로 남겨 다시 계산한다.
        const changedDuringScan = hasSizeChangedSince(child.path, scanStartedAt);
        if (visibleEntryKeys.has(key)) {
          const nextPanels = updateEntrySizeAcrossPanels(
            leftPanel,
            rightPanel,
            child.path,
            child.size,
            status
          );
          leftPanel = nextPanels.leftPanel;
          rightPanel = nextPanels.rightPanel;
        }
        nextSizeCache[key] = child.size;
        nextStatusCache[key] = status;
        nextStaleCache[key] = changedDuringScan;
        changed = true;

        // 바로 아래 폴더만 디스크 캐시에 남기고, 더 깊은 결과는 이번 실행의 메모리에만 둔다.
        if (child.depth === 1 && !changedDuringScan) {
          queueStableSizeCacheWrite(child.path, child.size, status, scanStartedAt, false);
        } else {
          recordSizeScannedAt(child.path, scanStartedAt);
        }
        if (!changedDuringScan) {
          // 폴더에 들어가자마자 같은 값을 다시 계산하지 않게 한다.
          markSizeVerifiedThisSession(child.path);
        }
      }

      if (!changed) {
        return state;
      }

      return {
        sizeCache: nextSizeCache,
        sizeStatusCache: nextStatusCache,
        sizeCacheStale: nextStaleCache,
        leftPanel,
        rightPanel,
      };
    }),

  updateEntrySizeProgress: (_panel, path, size) =>
    set((state) => {
      const key = normalizePathKey(path);
      const previousSize = state.sizeCache[key];
      if (previousSize !== undefined) {
        rememberSizeBaseline(path, {
          size: previousSize,
          wasExact:
            isConfirmedSizeStatus(state.sizeStatusCache[key]) ||
            Boolean(state.sizeCacheStale[key]),
        });

        // 재검증 중에는 이미 표시 중인 값보다 작은 진행값으로 되돌리지 않는다(0에서 다시 오르며 깜빡이고 정렬이 흔들림).
        if (size <= previousSize) {
          return state;
        }
      }

      const nextPanels = updateEntrySizeAcrossPanels(
        state.leftPanel,
        state.rightPanel,
        path,
        size,
        "calculating"
      );
      const cachedSize = state.sizeCache[nextPanels.normalizedPath];

      if (
        cachedSize === size &&
        nextPanels.leftPanel === state.leftPanel &&
        nextPanels.rightPanel === state.rightPanel
      ) {
        return state;
      }

      return {
        ...withChangedEntry(
          "sizeCache",
          state.sizeCache,
          nextPanels.normalizedPath,
          size
        ),
        leftPanel: nextPanels.leftPanel,
        rightPanel: nextPanels.rightPanel,
      };
    }),

  setEntrySizeStatus: (_panel, path, status) =>
    set((state) => {
      const nextPanels = updateEntrySizeStatusAcrossPanels(
        state.leftPanel,
        state.rightPanel,
        path,
        status
      );
      const cachedStatus = state.sizeStatusCache[nextPanels.normalizedPath];
      const nextSizeStatusCache = shouldCacheSizeStatus(status)
        ? assignEntry(state.sizeStatusCache, nextPanels.normalizedPath, status)
        : state.sizeStatusCache;
      const nextCachedStatus = shouldCacheSizeStatus(status)
        ? status
        : cachedStatus;

      if (
        nextCachedStatus === cachedStatus &&
        nextPanels.leftPanel === state.leftPanel &&
        nextPanels.rightPanel === state.rightPanel
      ) {
        return state;
      }

      return {
        ...(nextCachedStatus === cachedStatus
          ? {}
          : {
              sizeStatusCache: nextSizeStatusCache,
            }),
        leftPanel: nextPanels.leftPanel,
        rightPanel: nextPanels.rightPanel,
      };
    }),
  ...createPanelStoreSizeCacheActions(set),
});

export const createPanelStoreSizeActions = (set: PanelStoreSet): SizeActions => {
  // 모아 둔 갱신을 초안 상태에 차례로 적용한 뒤 구독자에게는 한 번만 알린다.
  setSizeUpdateCommit((updates) =>
    set((state) => {
      let draft = state;
      const actions = buildSizeActions((updater) => {
        const next = typeof updater === "function" ? updater(draft) : updater;
        if (next !== draft) {
          draft = { ...draft, ...next };
        }
      });
      runWithSharedCopies(() => updates.forEach((update) => update(actions)));
      return draft;
    })
  );

  return buildSizeActions(set);
};
