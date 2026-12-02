// Git 상태 조회 결과의 TTL 캐시, 실패 기록, 진행 중 요청을 경로별로 보관하는 스토어.
import { create } from "zustand";

export interface GitStatus {
  branch: string;
  modified: string[];
  added: string[];
  deleted: string[];
  untracked: string[];
}

interface CachedGitStatus {
  data: GitStatus | null;
  timestamp: number;
}

// hit이면서 data가 null인 경우도 "조회했지만 상태가 없음"이라는 캐시된 결과다. 미스와 구분한다.
export type GitStatusCacheResult =
  | { hit: true; data: GitStatus | null }
  | { hit: false };

interface GitStatusStore {
  cache: Map<string, CachedGitStatus>;
  // 경로별 마지막 실패 시각. TTL 동안 같은 경로 재조회를 막는 용도.
  failures: Map<string, number>;
  // 같은 경로에 요청이 겹치지 않도록 진행 중인 Promise를 공유한다.
  inFlight: Map<string, Promise<GitStatus | null>>;
  setStatus: (path: string, status: GitStatus | null) => void;
  getCachedStatus: (path: string, ttlMs?: number) => GitStatusCacheResult;
  getStatus: (path: string, ttlMs?: number) => GitStatus | null;
  setFailure: (path: string) => void;
  clearFailure: (path: string) => void;
  hasFreshFailure: (path: string, ttlMs?: number) => boolean;
  setInFlight: (path: string, request: Promise<GitStatus | null>) => void;
  getInFlight: (path: string) => Promise<GitStatus | null> | null;
  clearInFlight: (path: string, request?: Promise<GitStatus | null>) => void;
  clear: () => void;
}

const TTL_MS = 30 * 1000; // 30 seconds
const FAILURE_TTL_MS = 30 * 1000;

export const useGitStatusStore = create<GitStatusStore>((set, get) => ({
  cache: new Map(),
  failures: new Map(),
  inFlight: new Map(),

  setStatus: (path: string, status: GitStatus | null) => {
    const { cache, failures } = get();
    // Map을 직접 바꾼 뒤 새 Map으로 교체해야 구독자가 변경을 감지한다.
    cache.set(path, { data: status, timestamp: Date.now() });
    failures.delete(path);
    set({ cache: new Map(cache), failures: new Map(failures) });
  },

  getCachedStatus: (path: string, ttlMs = TTL_MS) => {
    const { cache } = get();
    const cached = cache.get(path);

    if (!cached) {
      return { hit: false };
    }

    const age = Date.now() - cached.timestamp;
    if (age > ttlMs) {
      cache.delete(path);
      set({ cache: new Map(cache) });
      return { hit: false };
    }

    return { hit: true, data: cached.data };
  },

  getStatus: (path: string, ttlMs = TTL_MS) => {
    const cached = get().getCachedStatus(path, ttlMs);
    return cached.hit ? cached.data : null;
  },

  setFailure: (path: string) => {
    const { failures } = get();
    failures.set(path, Date.now());
    set({ failures: new Map(failures) });
  },

  clearFailure: (path: string) => {
    const { failures } = get();
    if (!failures.has(path)) return;
    failures.delete(path);
    set({ failures: new Map(failures) });
  },

  hasFreshFailure: (path: string, ttlMs = FAILURE_TTL_MS) => {
    const { failures } = get();
    const failedAt = failures.get(path);

    if (failedAt === undefined) {
      return false;
    }

    if (Date.now() - failedAt > ttlMs) {
      failures.delete(path);
      set({ failures: new Map(failures) });
      return false;
    }

    return true;
  },

  setInFlight: (path: string, request: Promise<GitStatus | null>) => {
    const { inFlight } = get();
    inFlight.set(path, request);
    set({ inFlight: new Map(inFlight) });
  },

  getInFlight: (path: string) => get().inFlight.get(path) ?? null,

  clearInFlight: (path: string, request?: Promise<GitStatus | null>) => {
    const { inFlight } = get();
    // 더 새 요청이 등록된 뒤에 늦게 끝난 이전 요청이 그 항목을 지우지 않게 한다.
    if (request && inFlight.get(path) !== request) {
      return;
    }
    inFlight.delete(path);
    set({ inFlight: new Map(inFlight) });
  },

  clear: () => {
    set({ cache: new Map(), failures: new Map(), inFlight: new Map() });
  },
}));
