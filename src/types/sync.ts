export type SyncStatus = "LeftOnly" | "RightOnly" | "LeftNewer" | "RightNewer" | "Different" | "Same";
export type SyncDirection = "toRight" | "toLeft" | "skip";
export type SyncEntryKind = "file" | "directory";

export interface SyncItem {
  relPath: string;
  leftPath: string | null;
  rightPath: string | null;
  leftKind: SyncEntryKind | null;
  rightKind: SyncEntryKind | null;
  leftRevision: string | null;
  rightRevision: string | null;
  status: SyncStatus;
  direction: SyncDirection;
}

/** 읽지 못해 비교에서 뺀 항목 */
export interface SyncSkippedEntry {
  side: "left" | "right";
  relPath: string;
}

export interface SyncCompareResult {
  items: SyncItem[];
  skipped: SyncSkippedEntry[];
}
