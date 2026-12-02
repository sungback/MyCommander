// 폴더 크기 백그라운드 계산의 상수·스케줄러 상태·경로 분류 규칙. 느리거나 부하가 큰 경로의 자동 정확 계산을 피하는 기준이다.
import type { FileEntry } from "../../../types/file";
import {
  isConfirmedSizeStatus,
  isSizeVerifiedThisSession,
} from "../../../store/panelStoreFileHelpers";
import { getPathBelowVerifiedLocalRoot } from "./storageClassification";

// 동시 실행 수 상한. 정확 계산은 디스크 부하가 커서 추정보다 더 낮게 제한한다.
export const MAX_BACKGROUND_DIR_SIZE_WORKERS = 2;
export const MAX_BACKGROUND_EXACT_WORKERS = 1;
// 빠른 추정의 탐색 범위(깊이·항목 수). 루트는 얕게, 클라우드·AppData처럼 구조가 깊은 곳은 넓게 잡는다.
export const DEFAULT_ESTIMATE_OPTIONS = { maxDepth: 1, maxEntries: 200 };
export const ROOT_ESTIMATE_OPTIONS = { maxDepth: 0, maxEntries: 100 };
export const DEEP_ESTIMATE_OPTIONS = { maxDepth: 3, maxEntries: 1500 };
export const CLOUD_STORAGE_PATH_MARKERS = [
  "cloudstorage",
  "drivefs",
  "dropbox",
  "google drive",
  "icloud drive",
  "iclouddrive",
  "my drive",
  "onedrive",
  "shared drives",
  "공유 드라이브",
  "내 드라이브",
];
export const VOLATILE_AUTO_SCAN_PATH_COMPONENTS = [
  "appdata",
];

/** 추정(queue)과 정확 계산(exactQueue)을 따로 관리하는 스케줄러 상태. 중복 요청을 막기 위해 대기·완료 경로 집합을 함께 둔다. */
export interface BackgroundSizeScheduler {
  activeCount: number;
  queue: Array<{ path: string }>;
  queuedPaths: Set<string>;
  settledPaths: Set<string>;
  activeExactCount: number;
  exactQueue: Array<{ attemptKey: string; path: string }>;
  queuedExactPaths: Set<string>;
  settledExactPaths: Set<string>;
  activeExactScans: Map<string, string>;
}

export const createScheduler = (): BackgroundSizeScheduler => ({
  activeCount: 0,
  queue: [],
  queuedPaths: new Set(),
  settledPaths: new Set(),
  activeExactCount: 0,
  exactQueue: [],
  queuedExactPaths: new Set(),
  settledExactPaths: new Set(),
  activeExactScans: new Map(),
});

/** 같은 항목을 같은 상태에서 다시 정확 계산하지 않도록 구분하는 키. 크기·상태·stale 여부가 바뀌면 새 시도로 본다. */
export const getExactAttemptKey = (entry: FileEntry, isStale: boolean) =>
  [
    entry.path.normalize("NFC"),
    entry.size ?? "",
    entry.sizeStatus ?? "",
    isStale ? "stale" : "fresh",
  ].join("|");

/** 현재 폴더 위치에 맞는 추정 범위를 고른다. 드라이브 루트는 얕게, 클라우드·AppData류는 깊게 본다. */
export const getAutomaticEstimateOptions = (currentPath: string) => {
  const trimmed = currentPath.replace(/[\\/]+$/, "");
  if (trimmed === "" || /^[A-Za-z]:$/.test(trimmed)) {
    return ROOT_ESTIMATE_OPTIONS;
  }

  const pathLower = trimmed.toLowerCase();
  if (
    pathLower.includes("appdata") ||
    pathLower.endsWith("내 드라이브") ||
    pathLower.endsWith("my drive") ||
    pathLower.includes("cloudstorage") ||
    pathLower.includes("dropbox") ||
    pathLower.includes("onedrive")
  ) {
    return DEEP_ESTIMATE_OPTIONS;
  }

  return DEFAULT_ESTIMATE_OPTIONS;
};

const normalizeForCloudMarkerMatch = (path: string) =>
  path
    .replace(/[\\/]+/g, "/")
    .split("/")
    .filter(Boolean)
    .join("/")
    .toLowerCase();

const hasCloudStorageMarker = (normalizedLowerPath: string) =>
  CLOUD_STORAGE_PATH_MARKERS.some((marker) =>
    normalizedLowerPath.includes(marker.toLowerCase())
  );

/**
 * 클라우드 폴더로 추정되면 true.
 * 이름이 클라우드처럼 보여도 백엔드가 로컬 폴더로 확인한 경로(그 아래 구간에 클라우드 이름이 없는 경우)는 false다.
 */
export const isLikelyCloudStoragePath = (path: string) =>
  hasCloudStorageMarker(
    normalizeForCloudMarkerMatch(getPathBelowVerifiedLocalRoot(path) ?? path)
  );

/** Windows 경로 중 AppData처럼 내용이 자주 바뀌고 큰 폴더인지 판별한다. 비 Windows 경로는 항상 false. */
export const isLikelyVolatileAutoScanPath = (path: string) => {
  if (!path.includes("\\") && !/^[A-Za-z]:[\\/]/.test(path)) {
    return false;
  }

  const components = path
    .replace(/[\\/]+/g, "/")
    .split("/")
    .filter(Boolean)
    .map((component) => component.toLowerCase());

  return VOLATILE_AUTO_SCAN_PATH_COMPONENTS.some((component) =>
    components.includes(component)
  );
};

/** 사용자 데이터가 모여 있어 전체 스캔 비용이 큰 시스템 폴더인지 판별한다. */
export const isLikelyHeavySystemPath = (path: string) => {
  const normalized = path
    .replace(/[\\/]+/g, "/")
    .replace(/\/$/, "")
    .toLowerCase();

  return (
    normalized.endsWith("/users") ||
    normalized.endsWith("/windows") ||
    normalized.endsWith("/program files") ||
    normalized.endsWith("/program files (x86)") ||
    normalized.endsWith("/system") ||
    normalized.endsWith("/usr")
  );
};

/** 현재 폴더에서 정확 크기를 자동으로 계산해도 되는지. 루트·클라우드·휘발성·대형 시스템 경로는 제외한다. */
export const shouldAutoScanExactSizes = (currentPath: string) =>
  getAutomaticEstimateOptions(currentPath) !== ROOT_ESTIMATE_OPTIONS &&
  !isLikelyCloudStoragePath(currentPath) &&
  !isLikelyVolatileAutoScanPath(currentPath) &&
  !isLikelyHeavySystemPath(currentPath);

/** 항목을 정확 계산 대기열에 넣을지 판단한다. 자동 계산을 제한하는 경로(클라우드 등)는 항상 제외한다. */
export const shouldQueueExactBackgroundScan = (
  entry: FileEntry,
  isStale: boolean
) => {
  if (entry.kind !== "directory" || entry.name === "..") {
    return false;
  }

  if (isLikelyCloudStoragePath(entry.path)) {
    return false;
  }

  if (isLikelyVolatileAutoScanPath(entry.path)) {
    return false;
  }

  if (isLikelyHeavySystemPath(entry.path)) {
    return false;
  }

  if (isConfirmedSizeStatus(entry.sizeStatus) && !isSizeVerifiedThisSession(entry.path)) {
    // 영속 캐시에서 복원된 exact 값은 세션당 한 번 백그라운드로 재검증한다.
    return true;
  }

  return entry.sizeStatus === "estimated" || entry.sizeStatus === "partial" || isStale;
};
