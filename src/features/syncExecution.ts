import { SyncDirection, SyncEntryKind, SyncItem, SyncStatus } from "../types/sync";
import { joinPath } from "../utils/path";

export interface SyncExecutionOperation {
  direction: Exclude<SyncDirection, "skip">;
  relPath: string;
  sourcePath: string;
  sourceKind: SyncEntryKind;
  targetPath: string | null;
  sourceRevision: string | null;
  targetRevision: string | null;
  status: SyncStatus;
}

const normalizeRelativePath = (path: string): string =>
  path.normalize("NFC").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");

const isDescendantRelativePath = (ancestor: string, candidate: string): boolean => {
  const normalizedAncestor = normalizeRelativePath(ancestor);
  const normalizedCandidate = normalizeRelativePath(candidate);

  if (!normalizedAncestor || normalizedAncestor === normalizedCandidate) {
    return false;
  }

  return normalizedCandidate.startsWith(`${normalizedAncestor}/`);
};

// 같은 경로가 한쪽은 파일, 다른 쪽은 폴더면 어느 방향으로도 동기화하지 않는다.
export const isKindMismatch = (item: SyncItem): boolean =>
  item.leftKind !== null && item.rightKind !== null && item.leftKind !== item.rightKind;

export const buildSyncExecutionOperations = (
  syncItems: SyncItem[],
  leftRoot: string,
  rightRoot: string
): SyncExecutionOperation[] => {
  const candidateOperations = syncItems.flatMap<SyncExecutionOperation>((item) => {
    if (item.direction === "skip" || isKindMismatch(item)) {
      return [];
    }

    const direction = item.direction;
    const sourcePath = direction === "toRight" ? item.leftPath : item.rightPath;
    const sourceKind = direction === "toRight" ? item.leftKind : item.rightKind;
    const targetRoot = direction === "toRight" ? rightRoot : leftRoot;
    const comparedTargetPath = direction === "toRight" ? item.rightPath : item.leftPath;
    const oneSided = item.status === "LeftOnly" || item.status === "RightOnly";

    if (!sourcePath || !sourceKind) {
      return [];
    }

    if (sourceKind === "directory" && !oneSided) {
      return [];
    }

    return [
      {
        direction,
        relPath: item.relPath,
        sourcePath,
        sourceKind,
        targetPath: oneSided ? joinPath(targetRoot, item.relPath) : comparedTargetPath,
        sourceRevision: direction === "toRight" ? item.leftRevision : item.rightRevision,
        targetRevision: direction === "toRight" ? item.rightRevision : item.leftRevision,
        status: item.status,
      },
    ];
  });

  return candidateOperations.filter((operation) => {
    return !candidateOperations.some(
      (candidate) =>
        candidate !== operation &&
        candidate.direction === operation.direction &&
        candidate.sourceKind === "directory" &&
        isDescendantRelativePath(candidate.relPath, operation.relPath)
    );
  });
};
