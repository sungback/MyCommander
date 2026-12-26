export type SearchScope = "name" | "path" | "content";
export type SearchEntryKind = "all" | "files" | "directories";

export const DEFAULT_SEARCH_MAX_RESULTS = 5000;

export interface SearchOptions {
  query: string;
  useRegex: boolean;
  caseSensitive: boolean;
  includeHidden: boolean;
  scope: SearchScope;
  entryKind: SearchEntryKind;
  extensions: string[];
  minSizeBytes: number | null;
  maxSizeBytes: number | null;
  modifiedAfterMs: number | null;
  modifiedBeforeMs: number | null;
  maxResults: number;
  // node_modules와 빌드용 target 폴더를 건너뛴다. null이면 검색 범위의 기본값(내용 검색만 켜짐)을 따른다.
  excludeDependencyDirs: boolean | null;
}
