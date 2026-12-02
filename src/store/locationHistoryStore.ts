// 방문한 폴더 기록(최근·자주 가는 위치)을 localStorage에 보관하는 스토어.
import { create } from "zustand";
import { normalizePathForComparison } from "../utils/path";
import { getPathDisplayName } from "../utils/pathDisplay";

export interface LocationHistoryEntry {
  path: string;
  name: string;
  lastVisited: number;
  visitCount: number;
}

interface LocationHistoryState {
  locations: LocationHistoryEntry[];
  recordLocation: (path: string, name?: string) => void;
  removeLocation: (path: string) => void;
  clearLocations: () => void;
}

const LOCATION_HISTORY_STORAGE_KEY = "total-commander:location-history";
const MAX_LOCATION_HISTORY_ENTRIES = 50;
const MAX_ENTRY_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const getLocationName = (path: string) => getPathDisplayName(path);

const isLocationHistoryEntry = (value: unknown): value is LocationHistoryEntry => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const path = Reflect.get(value, "path");
  const name = Reflect.get(value, "name");
  const lastVisited = Reflect.get(value, "lastVisited");
  const visitCount = Reflect.get(value, "visitCount");

  return (
    typeof path === "string" &&
    path.length > 0 &&
    typeof name === "string" &&
    name.length > 0 &&
    typeof lastVisited === "number" &&
    Number.isFinite(lastVisited) &&
    typeof visitCount === "number" &&
    Number.isFinite(visitCount)
  );
};

// 저장값이 깨졌거나 오래된 항목은 걸러내고 최신순·개수 제한을 다시 적용해 복원한다.
const readLocations = (): LocationHistoryEntry[] => {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(LOCATION_HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const now = Date.now();
    return parsed
      .filter(isLocationHistoryEntry)
      .filter((entry) => now - entry.lastVisited < MAX_ENTRY_AGE_MS)
      .sort((left, right) => right.lastVisited - left.lastVisited)
      .slice(0, MAX_LOCATION_HISTORY_ENTRIES);
  } catch {
    return [];
  }
};

const writeLocations = (locations: LocationHistoryEntry[]) => {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      LOCATION_HISTORY_STORAGE_KEY,
      JSON.stringify(locations)
    );
  } catch {
    // Ignore storage errors.
  }
};

// 같은 폴더의 표기 차이(구분자·끝 슬래시·Windows 경로의 대소문자)를 한 항목으로 합치기 위한 비교 키.
const normalizeLocationPath = (path: string) =>
  normalizePathForComparison(path.trim());

const sortByLastVisited = (locations: LocationHistoryEntry[]) =>
  [...locations].sort((left, right) => right.lastVisited - left.lastVisited);

/** 최근 방문순 위치 목록. */
export const getRecentLocations = (
  locations: LocationHistoryEntry[],
  limit = 8
) => sortByLastVisited(locations).slice(0, limit);

/** 2회 이상 방문한 위치를 방문 횟수순(같으면 최근순)으로 돌려준다. */
export const getFrequentLocations = (
  locations: LocationHistoryEntry[],
  limit = 5
) =>
  [...locations]
    .filter((entry) => entry.visitCount > 1)
    .sort(
      (left, right) =>
        right.visitCount - left.visitCount || right.lastVisited - left.lastVisited
    )
    .slice(0, limit);

export const useLocationHistoryStore = create<LocationHistoryState>((set) => ({
  locations: readLocations(),

  recordLocation: (path, name) =>
    set((state) => {
      const trimmedPath = path.trim();
      if (!trimmedPath) {
        return state;
      }

      const normalizedPath = normalizeLocationPath(trimmedPath);
      const now = Date.now();
      const nextEntryName = name?.trim() || getLocationName(trimmedPath);
      const fresh = state.locations.filter(
        (entry) => now - entry.lastVisited < MAX_ENTRY_AGE_MS
      );
      // 기존 항목은 방문 횟수만 이어받고 경로·이름은 이번 값으로 갱신한다.
      const existing = fresh.find(
        (entry) => normalizeLocationPath(entry.path) === normalizedPath
      );

      const next = sortByLastVisited([
        {
          path: trimmedPath,
          name: nextEntryName,
          lastVisited: now,
          visitCount: (existing?.visitCount ?? 0) + 1,
        },
        ...fresh.filter(
          (entry) => normalizeLocationPath(entry.path) !== normalizedPath
        ),
      ]).slice(0, MAX_LOCATION_HISTORY_ENTRIES);

      writeLocations(next);
      return { locations: next };
    }),

  removeLocation: (path) =>
    set((state) => {
      const normalizedPath = normalizeLocationPath(path);
      const next = state.locations.filter(
        (entry) => normalizeLocationPath(entry.path) !== normalizedPath
      );

      if (next.length === state.locations.length) {
        return state;
      }

      writeLocations(next);
      return { locations: next };
    }),

  clearLocations: () =>
    set(() => {
      writeLocations([]);
      return { locations: [] };
    }),
}));
