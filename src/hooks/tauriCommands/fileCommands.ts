// 파일 관련 Tauri 명령 클라이언트. IPC 인자는 Rust 쪽 snake_case 이름으로 변환해 보낸다.
import { invoke } from "@tauri-apps/api/core";
import { BatchRenameOperation } from "../../features/multiRename";
import type {
  DirectorySizeStatus,
  FileEntry,
  ScannedChildDirectorySize,
} from "../../types/file";
import type { SqliteDatabasePreview } from "../../types/sqlitePreview";

export type PersistentDirectorySizeStatus = Extract<
  DirectorySizeStatus,
  "exact" | "limited" | "estimated" | "partial"
>;

// provider: 파일 제공자 폴더, local: 일반 로컬 폴더, unknown: 판단 불가
export type StorageKind = "provider" | "local" | "unknown";

export interface FileAttributes {
  modifiedMs: number | null;
  readOnly: boolean;
  isDir: boolean;
  isSymlink: boolean;
}

interface RawFileAttributes {
  modified_ms: number | null;
  read_only: boolean;
  is_dir: boolean;
  is_symlink: boolean;
}

const toFileAttributes = (raw: RawFileAttributes): FileAttributes => ({
  modifiedMs: raw.modified_ms,
  readOnly: raw.read_only,
  isDir: raw.is_dir,
  isSymlink: raw.is_symlink,
});

export interface DirectorySizeEstimate {
  size: number;
  isPartial: boolean;
  scannedEntries: number;
}

export interface DirectorySizeScanResult {
  size: number;
  isPartial: boolean;
  scannedEntries: number;
  errorCount: number;
  // 권한이 없어 읽지 못한 항목 수. 0보다 크면 size는 하한값이다.
  inaccessibleCount: number;
  // 하드링크 파일이 하나라도 있으면 true. 공유 파일은 폴더마다 전체 크기로 잡힌다.
  hasHardLinks: boolean;
  // 스캔을 실제로 시작한 시각(Unix ms). 같은 경로의 진행 중인 스캔에 합류한 요청도 이 값을 받는다.
  startedAtMs: number;
  // 스캔하며 함께 구한 하위 폴더 결과(깊이 1~2, 큰 폴더부터 최대 2,000개)
  children: ScannedChildDirectorySize[];
}

export interface TransferSpaceCheck {
  /** 옮기는 데 필요한 크기. complete가 false면 하한값이다. */
  requiredBytes: number;
  /** 대상 볼륨의 남은 공간. 알 수 없으면 null */
  availableBytes: number | null;
  complete: boolean;
  insufficient: boolean;
}

export interface DirectorySizeProgressEvent {
  scanId: string;
  path: string;
  size: number;
  isPartial: boolean;
  scannedEntries: number;
  completed: boolean;
}

export interface PersistentDirectorySizeCacheEntry {
  path: string;
  size: number;
  status: PersistentDirectorySizeStatus;
  scannedAt: number;
  lastUsedAt: number;
  isStale: boolean;
}

export interface PersistentDirectorySizeCacheUpdate {
  path: string;
  size: number;
  status: PersistentDirectorySizeStatus;
  scannedAt?: number;
  lastUsedAt?: number;
}

interface DirectorySizeEstimateResponse {
  size: number;
  isPartial: boolean;
  scannedEntries: number;
}

interface DirectorySizeScanResponse {
  size: number;
  isPartial: boolean;
  scannedEntries: number;
  errorCount: number;
  inaccessibleCount: number;
  hasHardLinks: boolean;
  startedAtMs: number;
  children: ScannedChildDirectorySize[];
}

interface PersistentDirectorySizeCacheLoadResponse {
  version: number;
  entries: PersistentDirectorySizeCacheEntry[];
  loadedAt: number;
}

// 컴포넌트·일반 훅은 이 객체를 직접 쓰지 않고 useFileSystem()을 거친다.
export const fileCommands = {
  listDirectory: async (
    path: string,
    showHidden: boolean = false
  ): Promise<FileEntry[]> => {
    try {
      return await invoke<FileEntry[]>("list_directory", { path, show_hidden: showHidden });
    } catch (e) {
      console.error("Failed to list directory:", e);
      throw e;
    }
  },

  createDirectory: async (path: string): Promise<void> => {
    await invoke("create_directory", { path });
  },

  createFile: async (path: string): Promise<void> => {
    await invoke("create_file", { path });
  },

  // permanent일 때만 confirmed_path_count를 보내 백엔드가 영구 삭제 대상 수를 다시 확인하게 한다. 휴지통 이동 실패를 영구 삭제로 대체하지 않는다.
  deleteFiles: async (paths: string[], permanent: boolean = false): Promise<void> => {
    await invoke("delete_files", {
      paths,
      permanent,
      confirmed_path_count: permanent ? paths.length : undefined,
    });
  },

  copyFiles: async (
    sourcePaths: string[],
    targetPath: string,
    keepBoth?: boolean,
    overwrite?: boolean
  ): Promise<string[]> => {
    return await invoke<string[]>("copy_files", {
      source_paths: sourcePaths,
      target_path: targetPath,
      keep_both: keepBoth ?? false,
      overwrite: overwrite ?? false,
    });
  },

  moveFiles: async (
    sourcePaths: string[],
    targetDir: string,
    overwrite: boolean = false
  ): Promise<void> => {
    await invoke("move_files", {
      source_paths: sourcePaths,
      target_dir: targetDir,
      ...(overwrite ? { overwrite: true } : {}),
    });
  },

  // 복사 전 대상에 이미 있는 항목 목록을 가져와 덮어쓰기/둘 다 유지 선택에 쓴다.
  checkCopyConflicts: async (
    sourcePaths: string[],
    targetPath: string
  ): Promise<string[]> => {
    return await invoke<string[]>("check_copy_conflicts", {
      source_paths: sourcePaths,
      target_path: targetPath,
    });
  },

  checkTransferSpace: async (
    sourcePaths: string[],
    targetPath: string,
    isMove: boolean
  ): Promise<TransferSpaceCheck> => {
    return await invoke<TransferSpaceCheck>("check_transfer_space", {
      source_paths: sourcePaths,
      target_path: targetPath,
      is_move: isMove,
    });
  },

  renameFile: async (oldPath: string, newPath: string): Promise<void> => {
    await invoke("rename_file", {
      old_path: oldPath,
      new_path: newPath,
    });
  },

  getFileAttributes: async (path: string): Promise<FileAttributes> =>
    toFileAttributes(await invoke<RawFileAttributes>("get_file_attributes", { path })),

  // 바꾸지 않을 값은 null로 보낸다. 항목 자체만 바꾸고 하위 항목에는 적용하지 않는다.
  setFileAttributes: async (
    path: string,
    modifiedMs: number | null,
    readOnly: boolean | null
  ): Promise<FileAttributes> =>
    toFileAttributes(
      await invoke<RawFileAttributes>("set_file_attributes", {
        path,
        modified_ms: modifiedMs,
        read_only: readOnly,
      })
    ),

  applyBatchRename: async (operations: BatchRenameOperation[]): Promise<void> => {
    await invoke("apply_batch_rename", {
      operations: operations.map((operation) => ({
        old_path: operation.oldPath,
        new_path: operation.newPath,
      })),
    });
  },

  // 읽기 상한과 민감 경로 차단은 백엔드가 강제한다. 여기서 우회하지 않는다.
  readFileContent: async (path: string, maxBytes?: number): Promise<string> => {
    return await invoke<string>("read_file_content", {
      path,
      ...(maxBytes != null ? { max_bytes: maxBytes } : {}),
    });
  },

  readFileBinary: async (path: string, maxBytes?: number): Promise<ArrayBuffer> => {
    return await invoke<ArrayBuffer>("read_file_binary", {
      path,
      ...(maxBytes != null ? { max_bytes: maxBytes } : {}),
    });
  },

  previewSqliteDatabase: async (path: string): Promise<SqliteDatabasePreview> => {
    return await invoke<SqliteDatabasePreview>("preview_sqlite_database", { path });
  },

  classifyStoragePaths: async (paths: string[]): Promise<StorageKind[]> => {
    return await invoke<StorageKind[]>("classify_storage_paths", { paths });
  },

  estimateDirSize: async (
    path: string,
    options: { maxDepth?: number; maxEntries?: number } = {}
  ): Promise<DirectorySizeEstimate> => {
    const result = await invoke<DirectorySizeEstimateResponse>("estimate_dir_size", {
      path,
      max_depth: options.maxDepth,
      max_entries: options.maxEntries,
    });

    return {
      size: result.size,
      isPartial: result.isPartial,
      scannedEntries: result.scannedEntries,
    };
  },

  // 응답에 hasHardLinks/children이 없을 때를 대비해 기본값을 둔다.
  scanDirSize: async (
    path: string,
    scanId: string
  ): Promise<DirectorySizeScanResult> => {
    const result = await invoke<DirectorySizeScanResponse>("scan_dir_size", {
      path,
      scan_id: scanId,
    });

    return {
      size: result.size,
      isPartial: result.isPartial,
      scannedEntries: result.scannedEntries,
      errorCount: result.errorCount,
      inaccessibleCount: result.inaccessibleCount,
      hasHardLinks: result.hasHardLinks ?? false,
      startedAtMs: result.startedAtMs,
      children: result.children ?? [],
    };
  },

  cancelDirSizeScan: async (scanId: string): Promise<void> => {
    await invoke("cancel_dir_size_scan", { scan_id: scanId });
  },

  loadDirSizeCache: async (): Promise<PersistentDirectorySizeCacheEntry[]> => {
    const result = await invoke<PersistentDirectorySizeCacheLoadResponse>(
      "load_dir_size_cache"
    );

    return result.entries;
  },

  upsertDirSizeCacheEntries: async (
    entries: PersistentDirectorySizeCacheUpdate[]
  ): Promise<void> => {
    await invoke("upsert_dir_size_cache_entries", { entries });
  },

  deleteDirSizeCacheEntries: async (paths: string[]): Promise<void> => {
    await invoke("delete_dir_size_cache_entries", { paths });
  },
};
