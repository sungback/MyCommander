import { invoke } from "@tauri-apps/api/core";
import type { SyncDirection, SyncItem, SyncStatus } from "../../types/sync";

export const syncCommands = {
  compareDirectories: async (
    leftPath: string,
    rightPath: string,
    showHidden: boolean = false
  ): Promise<SyncItem[]> => {
    interface RawSyncItem {
      rel_path: string;
      left_path: string | null;
      right_path: string | null;
      left_kind: "file" | "directory" | null;
      right_kind: "file" | "directory" | null;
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

    const raw = await invoke<RawSyncItem[]>("compare_directories", {
      left: leftPath,
      right: rightPath,
      show_hidden: showHidden,
    });

    return raw.map((item) => ({
      relPath: item.rel_path,
      leftPath: item.left_path,
      rightPath: item.right_path,
      leftKind: item.left_kind,
      rightKind: item.right_kind,
      status: item.status,
      direction: autoDirection(item.status),
    }));
  },

  syncWatchedDirectories: async (paths: string[]): Promise<void> => {
    await invoke("sync_watched_directories", { paths });
  },
};
