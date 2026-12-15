import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface DuplicateFile {
  path: string;
  name: string;
  modifiedMs: number | null;
}

/** 내용이 같은 파일 묶음. 모든 파일의 크기는 size와 같다. */
export interface DuplicateGroup {
  size: number;
  files: DuplicateFile[];
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[];
  scannedFiles: number;
  skippedCount: number;
  wastedBytes: number;
}

export type DuplicatesStage = "scan" | "prefix" | "hash";

// Rust가 검색 중에 보내는 진행 상황(duplicates-progress 이벤트)
export interface DuplicatesProgress {
  jobId: string;
  stage: DuplicatesStage;
  filesDone: number;
  // scan 단계는 전체 개수를 몰라 0이다.
  filesTotal: number;
  currentName: string;
  bytesDone: number;
  bytesTotal: number;
}

export interface FindDuplicatesOptions {
  minSizeBytes?: number;
  includeHidden?: boolean;
}

// Rust가 작업 취소 시 돌려주는 오류 문자열(체크섬과 같은 취소 표지를 쓴다)
export const DUPLICATES_CANCELLED_ERROR = "cancelled";

export const duplicateCommands = {
  findDuplicateFiles: async (
    rootPath: string,
    options: FindDuplicatesOptions,
    jobId: string
  ): Promise<DuplicateScanResult> =>
    await invoke<DuplicateScanResult>("find_duplicate_files", {
      root_path: rootPath,
      min_size_bytes: options.minSizeBytes,
      include_hidden: options.includeHidden,
      job_id: jobId,
    }),

  // 반환값은 구독 해제 함수다.
  onDuplicatesProgress: async (
    handler: (progress: DuplicatesProgress) => void
  ): Promise<() => void> =>
    await listen<DuplicatesProgress>("duplicates-progress", (event) => handler(event.payload)),

  cancelFindDuplicates: async (jobId: string): Promise<void> => {
    await invoke("cancel_find_duplicates", { job_id: jobId });
  },
};
