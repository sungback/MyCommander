// 중복 파일 대화상자의 삭제 표시 규칙. 그룹마다 최소 한 파일은 남기는 것이 핵심 안전장치이다.
import type { DuplicateFile, DuplicateGroup } from "../hooks/tauriCommands/duplicateCommands";

export type KeepRule = "newest" | "oldest" | "shortest-path";

/** 삭제 대상으로 표시한 파일 경로의 집합. */
export type DeletionMarks = ReadonlySet<string>;

const comparePaths = (a: DuplicateFile, b: DuplicateFile) =>
  a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

// 수정 시간을 모르는 파일은 "최신 유지"에서 가장 불리하고 "오래된 것 유지"에서도 가장 불리하게 둔다.
const compareByRule = (rule: KeepRule) => (a: DuplicateFile, b: DuplicateFile) => {
  if (rule === "shortest-path") {
    return comparePaths(a, b);
  }
  const aKnown = a.modifiedMs !== null;
  const bKnown = b.modifiedMs !== null;
  if (aKnown !== bKnown) {
    return aKnown ? -1 : 1;
  }
  if (a.modifiedMs !== b.modifiedMs) {
    const diff = (a.modifiedMs ?? 0) - (b.modifiedMs ?? 0);
    return rule === "newest" ? -diff : diff;
  }
  return comparePaths(a, b);
};

/** 규칙에 따라 남길 파일 하나를 고른다. 동률이면 짧은 경로, 그다음 사전순으로 정해 결과가 항상 같다. */
export const pickKeeper = (group: DuplicateGroup, rule: KeepRule): DuplicateFile =>
  [...group.files].sort(compareByRule(rule))[0];

/** 그룹마다 규칙으로 고른 한 파일만 남기고 나머지를 모두 삭제 대상으로 표시한다. */
export const markAllExceptKeeper = (groups: DuplicateGroup[], rule: KeepRule): Set<string> => {
  const marks = new Set<string>();
  for (const group of groups) {
    const keeper = pickKeeper(group, rule);
    for (const file of group.files) {
      if (file.path !== keeper.path) {
        marks.add(file.path);
      }
    }
  }
  return marks;
};

const countUnmarked = (group: DuplicateGroup, marks: DeletionMarks) =>
  group.files.filter((file) => !marks.has(file.path)).length;

/** 이 파일을 지금 삭제 대상으로 표시할 수 있는지. 그룹의 마지막 남은 파일은 표시할 수 없다. */
export const canMark = (group: DuplicateGroup, path: string, marks: DeletionMarks): boolean =>
  marks.has(path) || countUnmarked(group, marks) > 1;

/** 표시를 뒤집는다. 그룹의 모든 파일이 표시되는 변경은 무시하고 같은 집합을 돌려준다. */
export const toggleMark = (
  group: DuplicateGroup,
  path: string,
  marks: DeletionMarks
): ReadonlySet<string> => {
  if (marks.has(path)) {
    const next = new Set(marks);
    next.delete(path);
    return next;
  }
  if (!canMark(group, path, marks)) {
    return marks;
  }
  return new Set(marks).add(path);
};

/**
 * 실제 삭제할 경로를 돌려준다. 그룹의 파일이 전부 표시된 경우(UI가 막지만 마지막 방어선)에는
 * 그 그룹의 표시를 모두 무시해 어떤 내용도 사라지지 않게 한다.
 */
export const getDeletionPaths = (groups: DuplicateGroup[], marks: DeletionMarks): string[] => {
  const paths: string[] = [];
  for (const group of groups) {
    if (countUnmarked(group, marks) === 0) {
      continue;
    }
    for (const file of group.files) {
      if (marks.has(file.path)) {
        paths.push(file.path);
      }
    }
  }
  return paths;
};

/** 삭제 대상으로 표시한 파일들의 크기 합계(지우면 늘어나는 여유 용량). */
export const sumMarkedBytes = (groups: DuplicateGroup[], marks: DeletionMarks): number =>
  groups.reduce(
    (total, group) =>
      total + group.size * group.files.filter((file) => marks.has(file.path)).length,
    0
  );
