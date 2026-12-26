import type { SearchSkipped } from "../../../hooks/useFileSystem";
import {
  DEFAULT_SEARCH_MAX_RESULTS,
  SearchOptions,
} from "../../../types/search";

export const createDefaultSearchOptions = (): SearchOptions => ({
  query: "",
  useRegex: false,
  caseSensitive: true,
  includeHidden: true,
  scope: "name",
  entryKind: "all",
  extensions: [],
  minSizeBytes: null,
  maxSizeBytes: null,
  modifiedAfterMs: null,
  modifiedBeforeMs: null,
  maxResults: DEFAULT_SEARCH_MAX_RESULTS,
  excludeDependencyDirs: null,
});

/** 사용자가 고르지 않았으면 파일을 읽어 오래 걸리는 내용 검색에서만 건너뛴다. */
export const skipsDependencyDirs = ({
  scope,
  excludeDependencyDirs,
}: Pick<SearchOptions, "scope" | "excludeDependencyDirs">) =>
  excludeDependencyDirs ?? scope === "content";

export const parseExtensionsInput = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim().toLowerCase().replace(/^\./, ""))
    .filter((item) => item.length > 0);

export const formatExtensionsInput = (extensions: string[]) =>
  extensions.join(", ");

export const parseOptionalNumberInput = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

export const parseDateStartMs = (value: string) => {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00.000`).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

export const parseDateEndMs = (value: string) => {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T23:59:59.999`).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

export const formatDateInput = (value: number | null) => {
  if (value === null) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toISOString().slice(0, 10);
};

/** 내용 검색에서 건너뛴 항목을 이유별로 요약한다. 없으면 빈 문자열이다. */
export const formatSearchSkipped = (skipped: SearchSkipped) => {
  const reasons = [
    [skipped.too_large, "over 5 MB"],
    [skipped.binary, "not plain text"],
    [skipped.unreadable, "unreadable or protected"],
    [skipped.cloud, "in the cloud"],
    [skipped.dependency_dirs, "node_modules/target folder(s)"],
  ] as const;
  const parts = reasons
    .filter(([count]) => count > 0)
    .map(([count, reason]) => `${count} ${reason}`);
  return parts.length > 0 ? `Not searched: ${parts.join(", ")}` : "";
};
