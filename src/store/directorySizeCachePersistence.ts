// 폴더 크기 캐시를 Rust 쪽 디스크 캐시에 모아서(디바운스) 저장하고, 앱 시작 시 불러오는 계층.
import {
  fileCommands,
  type PersistentDirectorySizeCacheEntry,
  type PersistentDirectorySizeCacheUpdate,
} from "../hooks/tauriCommands/fileCommands";
import { showTransientToast } from "./toastStore";

const PERSIST_DEBOUNCE_MS = 500;

// 경로별로 마지막 요청만 남겨 디바운스 구간의 중복 쓰기를 합친다.
const pendingUpserts = new Map<string, PersistentDirectorySizeCacheUpdate>();
const pendingDeletes = new Set<string>();
// window.setTimeout을 쓰므로 브라우저 타입(number)으로 고정한다. @types/node가 섞여도 바뀌지 않는다.
let flushTimer: number | null = null;
// 앱 시작 시 캐시 로드가 끝날 때까지 쓰기를 미룬다. 로드 전에 쓰면 저장된 정확한 값이 추정값으로 덮어써질 수 있다.
let initialLoadSettled: Promise<void> | null = null;
let loadFailureNotified = false;
let persistFailureNotified = false;

export const __resetPersistentSizeCacheNotificationsForTests = () => {
  loadFailureNotified = false;
  persistFailureNotified = false;
  initialLoadSettled = null;
};

export const __getPendingPersistentSizeCacheUpsertsForTests = () =>
  Array.from(pendingUpserts.values());

export const __clearPendingPersistentSizeCacheWritesForTests = () => {
  pendingUpserts.clear();
  pendingDeletes.clear();
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
};

const isTauriRuntime = () => {
  if (typeof window === "undefined") {
    return false;
  }

  const tauriWindow = window as typeof window & {
    __TAURI__?: unknown;
    __TAURI_INTERNALS__?: unknown;
  };

  return Boolean(tauriWindow.__TAURI__ || tauriWindow.__TAURI_INTERNALS__);
};

const scheduleFlush = () => {
  if (!isTauriRuntime() || flushTimer !== null) {
    return;
  }

  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushPersistentSizeCacheWrites();
  }, PERSIST_DEBOUNCE_MS);
};

/** 디스크 캐시를 불러온다. Tauri 밖(브라우저·테스트)에서는 빈 배열이며, 실패해도 앱을 막지 않고 한 번만 알린다. */
export const loadPersistentSizeCache = async (): Promise<
  PersistentDirectorySizeCacheEntry[]
> => {
  if (!isTauriRuntime()) {
    return [];
  }

  const load = (async () => {
    try {
      return await fileCommands.loadDirSizeCache();
    } catch (error) {
      console.error("Failed to load directory size cache:", error);
      if (!loadFailureNotified) {
        loadFailureNotified = true;
        showTransientToast("저장된 폴더 크기 캐시를 불러오지 못했습니다.", {
          tone: "warning",
          durationMs: 2500,
        });
      }
      return [];
    }
  })();

  initialLoadSettled = load.then(() => undefined);
  return load;
};

/** 아직 저장되지 않은 쓰기 대기 항목을 버린다. 복원한 정확한 값을 추정값이 덮어쓰지 않게 할 때 쓴다. */
export const dropPendingPersistentSizeCacheUpserts = (paths: string[]) => {
  for (const path of paths) {
    pendingUpserts.delete(path);
  }
};

/** 저장 대기열에 추가한다. 같은 경로의 대기 중 삭제는 취소된다. */
export const queuePersistentSizeCacheUpsert = (
  entry: PersistentDirectorySizeCacheUpdate
) => {
  if (!isTauriRuntime()) {
    return;
  }

  pendingDeletes.delete(entry.path);
  pendingUpserts.set(entry.path, entry);
  scheduleFlush();
};

/** 삭제 대기열에 추가한다. 같은 경로의 대기 중 저장은 버려 오래된 값이 되살아나지 않게 한다. */
export const queuePersistentSizeCacheDelete = (paths: string[]) => {
  if (!isTauriRuntime()) {
    return;
  }

  for (const path of paths) {
    if (!path) {
      continue;
    }

    pendingUpserts.delete(path);
    pendingDeletes.add(path);
  }

  scheduleFlush();
};

/** 대기 중인 쓰기를 즉시 반영한다. 초기 로드가 끝난 뒤에 실행하며, 삭제를 저장보다 먼저 보낸다. */
export const flushPersistentSizeCacheWrites = async () => {
  if (!isTauriRuntime()) {
    return;
  }

  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }

  if (initialLoadSettled) {
    await initialLoadSettled;
  }

  const entries = Array.from(pendingUpserts.values());
  const paths = Array.from(pendingDeletes);
  pendingUpserts.clear();
  pendingDeletes.clear();

  try {
    if (paths.length > 0) {
      await fileCommands.deleteDirSizeCacheEntries(paths);
    }

    if (entries.length > 0) {
      await fileCommands.upsertDirSizeCacheEntries(entries);
    }
  } catch (error) {
    console.error("Failed to persist directory size cache:", error);
    if (!persistFailureNotified) {
      persistFailureNotified = true;
      showTransientToast("폴더 크기 캐시를 저장하지 못했습니다.", {
        tone: "warning",
        durationMs: 2500,
      });
    }
  }
};
