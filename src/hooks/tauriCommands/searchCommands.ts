import { invoke } from "@tauri-apps/api/core";
import {
  DEFAULT_SEARCH_MAX_RESULTS,
  SearchOptions,
} from "../../types/search";
import { skipsDependencyDirs } from "../../components/dialogs/search/searchOptions";

export interface SearchResult {
  name: string;
  path: string;
  size?: number;
  is_dir: boolean;
  // 내용 검색에서 처음 일치한 줄의 번호(1부터)와 일치 위치 주변 내용
  line_number?: number;
  line_text?: string;
}

/** 내용 검색에서 읽지 않고 건너뛴 항목 수. */
export interface SearchSkipped {
  binary: number;
  too_large: number;
  // 권한·읽기 오류와 민감 경로 차단
  unreadable: number;
  // 클라우드 폴더와 아직 내려받지 않은 클라우드 파일
  cloud: number;
  // 옵션으로 제외한 node_modules·target 폴더
  dependency_dirs: number;
}

export type SearchEvent =
  | { type: "ResultBatch"; payload: SearchResult[] }
  | { type: "Progress"; payload: { current_dir: string } }
  | { type: "Finished"; payload: { total_matches: number; skipped?: SearchSkipped } };

type SearchHandler = (event: SearchEvent) => void;

export const searchCommands = {
  searchFiles: async (
    startPath: string,
    queryOrOptions: string | SearchOptions,
    useRegexOrOnEvent: boolean | SearchHandler,
    maybeOnEvent?: SearchHandler,
    // cancelSearch로 멈출 때 이 검색을 가리키는 값
    jobId?: string
  ): Promise<void> => {
    const { Channel } = await import("@tauri-apps/api/core");
    const channel = new Channel<SearchEvent>();
    const options =
      typeof queryOrOptions === "string"
        ? {
            query: queryOrOptions,
            useRegex: useRegexOrOnEvent as boolean,
            caseSensitive: true,
            includeHidden: true,
            scope: "name" as const,
            entryKind: "all" as const,
            extensions: [],
            minSizeBytes: null,
            maxSizeBytes: null,
            modifiedAfterMs: null,
            modifiedBeforeMs: null,
            maxResults: DEFAULT_SEARCH_MAX_RESULTS,
            excludeDependencyDirs: null,
          }
        : queryOrOptions;
    const onEvent =
      typeof queryOrOptions === "string"
        ? maybeOnEvent
        : (useRegexOrOnEvent as SearchHandler);

    channel.onmessage = onEvent ?? (() => {});

    await invoke("search_files", {
      start_path: startPath,
      query: options.query,
      use_regex: options.useRegex,
      case_sensitive: options.caseSensitive,
      include_hidden: options.includeHidden,
      scope: options.scope,
      entry_kind: options.entryKind,
      extensions: options.extensions,
      min_size_bytes: options.minSizeBytes,
      max_size_bytes: options.maxSizeBytes,
      modified_after_ms: options.modifiedAfterMs,
      modified_before_ms: options.modifiedBeforeMs,
      max_results: options.maxResults,
      exclude_dependency_dirs: skipsDependencyDirs(options),
      job_id: jobId,
      on_event: channel,
    });
  },

  /** 실행 중인 검색을 멈춘다. 이미 끝난 검색이면 아무 일도 하지 않는다. */
  cancelSearch: async (jobId: string): Promise<void> => {
    await invoke("cancel_search", { job_id: jobId });
  },
};
