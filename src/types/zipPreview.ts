export interface ZipEntryPreview {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  modified?: string | null;
  comment?: string | null;
}

/** 선택 해제 요청 항목. index는 entries 배열의 위치(ZIP 안의 순번)다. */
export interface ZipEntrySelection {
  index: number;
  path: string;
}

export interface ZipArchivePreview {
  fileName: string;
  fileSize: number;
  totalEntries: number;
  totalFiles: number;
  totalDirs: number;
  totalUncompressedSize: number;
  totalCompressedSize: number;
  entries: ZipEntryPreview[];
  comment?: string | null;
}
