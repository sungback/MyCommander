import type { FileEntry } from "../../../types/file";
import type { SyncDirection, SyncItem, SyncStatus } from "../../../types/sync";
import { isKindMismatch } from "../../../features/syncExecution";
import { getPanelAccessPath } from "../../../utils/panelPath";

export { getPanelAccessPath };

// 동기화 다이얼로그 단계: 경로 입력 -> 비교 중 -> 결과 -> 실행 중
export type SyncStage = "paths" | "analyzing" | "results" | "executing";

export type SyncExecutionFailure = {
  relPath: string;
  message: string;
};

// 실패 항목이 많아도 오류 메시지가 길어지지 않도록 앞 몇 개만 보여준다
const MAX_FAILURES_TO_SHOW = 3;

export const formatSyncExecutionFailures = (
  failures: SyncExecutionFailure[]
) => {
  const visibleFailures = failures.slice(0, MAX_FAILURES_TO_SHOW);
  const failureDetails = visibleFailures
    .map((failure) => `${failure.relPath} (${failure.message})`)
    .join(", ");
  const hiddenFailureCount = failures.length - visibleFailures.length;
  const hiddenFailureSuffix =
    hiddenFailureCount > 0 ? `, and ${hiddenFailureCount} more` : "";
  const itemLabel = failures.length === 1 ? "item" : "items";

  return `${failures.length} ${itemLabel} failed to synchronize: ${failureDetails}${hiddenFailureSuffix}.`;
};

// 동기화 방향을 지정할 수 있는 항목인지 여부.
export const canSyncItem = (item: SyncItem): boolean =>
  item.status !== "Same" && !isKindMismatch(item);

// 불변 업데이트: 해당 index 항목의 방향만 바꾼 새 배열을 반환한다
export const updateSyncItemDirection = (
  items: SyncItem[],
  index: number,
  direction: SyncDirection
) =>
  items.map((item, itemIndex) =>
    itemIndex === index ? { ...item, direction } : item
  );

// 아직 skip인 항목에만 일괄 방향을 지정한다. 사용자가 이미 고른 방향과 지정 불가 항목은 건드리지 않는다.
export const selectAllPendingSyncItems = (
  items: SyncItem[],
  targetDirection: Exclude<SyncDirection, "skip">
) =>
  items.map((item) =>
    item.direction === "skip" && canSyncItem(item)
      ? { ...item, direction: targetDirection }
      : item
  );

// 차이가 있는 항목(Same 제외)의 최상위 이름. 하위 폴더 안의 차이는 그 폴더 이름으로 모은다.
export const getDifferingTopLevelNames = (items: SyncItem[]): Set<string> => {
  const names = new Set<string>();
  for (const item of items) {
    if (item.status === "Same") {
      continue;
    }
    const topLevelName = item.relPath.split(/[\\/]/)[0];
    if (topLevelName) {
      names.add(topLevelName.normalize("NFC"));
    }
  }
  return names;
};

// 패널 목록(루트 항목)에서 이름이 일치하는 항목의 경로. NFC/NFD 차이는 무시한다.
export const pickPanelPathsByName = (files: FileEntry[], names: Set<string>): string[] =>
  files
    .filter((file) => file.name !== ".." && names.has(file.name.normalize("NFC")))
    .map((file) => file.path);

// 파일/폴더 종류가 엇갈린 항목은 상태 대신 "Type Mismatch"로 표시한다
export const getItemStatusLabel = (item: SyncItem): string =>
  isKindMismatch(item) ? "Type Mismatch" : getStatusLabel(item.status);

export const getStatusColor = (status: SyncStatus): string => {
  switch (status) {
    case "LeftOnly":
      return "text-blue-400";
    case "RightOnly":
      return "text-green-400";
    case "LeftNewer":
      return "text-yellow-400";
    case "RightNewer":
      return "text-orange-400";
    case "Different":
      return "text-red-400";
    case "Same":
      return "text-gray-400";
    default:
      return "text-text-secondary";
  }
};

export const getStatusLabel = (status: SyncStatus): string => {
  switch (status) {
    case "LeftOnly":
      return "Left Only";
    case "RightOnly":
      return "Right Only";
    case "LeftNewer":
      return "Left Newer";
    case "RightNewer":
      return "Right Newer";
    case "Different":
      return "Different";
    case "Same":
      return "Same";
    default:
      return status;
  }
};
