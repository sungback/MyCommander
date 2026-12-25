import { invoke } from "@tauri-apps/api/core";
import type { SyncCompareResult, SyncDirection, SyncSkippedEntry, SyncStatus } from "../../types/sync";

export const syncCommands = {
  compareDirectories: async (
    leftPath: string,
    rightPath: string,
    showHidden: boolean = false
  ): Promise<SyncCompareResult> => {
    interface RawSyncItem {
      rel_path: string;
      left_path: string | null;
      right_path: string | null;
      left_kind: "file" | "directory" | null;
      right_kind: "file" | "directory" | null;
      left_revision: string | null;
      right_revision: string | null;
      status: SyncStatus;
    }

    const autoDirection = (status: SyncStatus): SyncDirection => {
      switch (status) {
        case "LeftOnly":
        case "LeftNewer":
          return "toRight";
        case "RightOnly":
        case "RightNewer":
          return "toLeft";
        // 최신 쪽을 알 수 없으므로 사용자가 방향을 고른다.
        case "Different":
        default:
          return "skip";
      }
    };

    const raw = await invoke<{
      items: RawSyncItem[];
      skipped: { side: SyncSkippedEntry["side"]; rel_path: string }[];
    }>("compare_directories", {
      left: leftPath,
      right: rightPath,
      show_hidden: showHidden,
    });

    return {
      items: raw.items.map((item) => ({
        relPath: item.rel_path,
        leftPath: item.left_path,
        rightPath: item.right_path,
        leftKind: item.left_kind,
        rightKind: item.right_kind,
        leftRevision: item.left_revision,
        rightRevision: item.right_revision,
        status: item.status,
        direction: autoDirection(item.status),
      })),
      skipped: raw.skipped.map((entry) => ({
        side: entry.side,
        relPath: entry.rel_path,
      })),
    };
  },

  /** 비교한 두 파일이 그대로 있을 때만 검토한 대상에 덮어쓴다. */
  copySyncFile: async (
    sourcePath: string,
    targetPath: string,
    sourceRevision: string,
    targetRevision: string
  ): Promise<void> => {
    await invoke("copy_sync_file", {
      source_path: sourcePath,
      target_path: targetPath,
      source_revision: sourceRevision,
      target_revision: targetRevision,
    });
  },

  syncWatchedDirectories: async (paths: string[]): Promise<void> => {
    await invoke("sync_watched_directories", { paths });
  },
};
