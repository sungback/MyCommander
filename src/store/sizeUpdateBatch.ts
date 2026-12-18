// 폴더 크기 갱신을 잠깐 모아 한 번에 반영한다.
// 갱신마다 크기 캐시 전체를 복사하면 캐시가 클수록(수천 항목) 화면 갱신이 느려지기 때문이다.
import type { PanelStoreActions } from "./panelStoreActionTypes";

export type BatchableSizeActions = Pick<
  PanelStoreActions,
  | "setEntrySizeStatus"
  | "updateEntrySize"
  | "updateEntrySizeEstimate"
  | "updateEntrySizeProgress"
  | "applyScannedChildSizes"
>;

type SizeUpdate = (actions: BatchableSizeActions) => void;

export const SIZE_UPDATE_BATCH_MS = 50;

let pending: SizeUpdate[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let commit: ((updates: SizeUpdate[]) => void) | null = null;
// 묶음 반영 중에 이미 복사해 둔 객체. null이면 묶음 밖이라 항상 새로 복사한다.
let ownedCopies: WeakSet<object> | null = null;

/** 값을 바꿔 쓸 수 있는 복사본을 돌려준다. 한 묶음 안에서는 같은 객체를 한 번만 복사한다. */
export const copyForWrite = <T extends object>(record: T): T => {
  if (ownedCopies?.has(record)) {
    return record;
  }

  const copy = { ...record };
  ownedCopies?.add(copy);
  return copy;
};

export const runWithSharedCopies = (run: () => void) => {
  ownedCopies = new WeakSet();
  try {
    run();
  } finally {
    ownedCopies = null;
  }
};

export const setSizeUpdateCommit = (next: (updates: SizeUpdate[]) => void) => {
  commit = next;
};

/** 모아 둔 갱신을 지금 반영한다. 무효화처럼 순서가 중요한 작업은 먼저 이 함수를 부른다. */
export const flushSizeUpdates = () => {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }

  if (pending.length === 0) {
    return;
  }

  const updates = pending;
  pending = [];
  commit?.(updates);
};

export const queueSizeUpdate = (update: SizeUpdate) => {
  pending.push(update);
  timer ??= setTimeout(flushSizeUpdates, SIZE_UPDATE_BATCH_MS);
};

export const __clearPendingSizeUpdatesForTests = () => {
  pending = [];
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
};

/** 백그라운드 크기 계산이 쓰는 갱신 함수. effect 의존성에 넣을 수 있게 참조가 고정돼 있다. */
export const batchedSizeActions: Omit<BatchableSizeActions, "applyScannedChildSizes"> = {
  setEntrySizeStatus: (...args) =>
    queueSizeUpdate((actions) => actions.setEntrySizeStatus(...args)),
  updateEntrySize: (...args) =>
    queueSizeUpdate((actions) => actions.updateEntrySize(...args)),
  updateEntrySizeEstimate: (...args) =>
    queueSizeUpdate((actions) => actions.updateEntrySizeEstimate(...args)),
  updateEntrySizeProgress: (...args) =>
    queueSizeUpdate((actions) => actions.updateEntrySizeProgress(...args)),
};
