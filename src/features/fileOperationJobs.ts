// 복사·이동·압축 작업 제출 payload 생성과 이동 되돌리기(undo) 연결.
import {
  buildMoveUndoEntries,
  useFileOperationUndoStore,
  type FileOperationUndoOperation,
} from "../store/fileOperationUndoStore";
import type { PanelPathLike } from "../utils/panelPath";
import { getPanelAccessPath, getPanelDisplayPath } from "../utils/panelPath";
import { getPathDirectoryName } from "../utils/path";
import type { JobRecord, JobSubmission } from "../types/job";

// 작업 큐 제출만 필요한 최소 클라이언트(테스트에서 대체하기 쉽게 좁혀 둔다).
export interface FileOperationJobClient {
  submitJob: (job: JobSubmission) => Promise<JobRecord>;
}

export interface FileOperationMoveClient {
  moveFiles: (
    sourcePaths: string[],
    targetDir: string,
    overwrite?: boolean
  ) => Promise<void>;
  // 일괄 이름 변경 되돌리기에 쓴다. 백엔드가 이름 교환(a↔b)을 안전하게 처리한다.
  applyBatchRename: (
    operations: { oldPath: string; newPath: string }[]
  ) => Promise<void>;
}

export interface SubmitCopyJobArgs {
  sourcePaths: string[];
  targetPath: string;
  keepBoth?: boolean;
  overwrite?: boolean;
}

export interface SubmitMoveJobWithUndoArgs {
  client: FileOperationJobClient;
  sourcePaths: string[];
  targetDir: string;
  targetIsDirectory: boolean;
  overwrite?: boolean;
}

// 압축 파일 이름의 기반. 끝 구분자를 떼고 마지막 경로 요소를 쓰며, 비어 있으면(루트 등) "Archive".
export const getArchiveStem = (path: string) =>
  path.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() || "Archive";

// 압축 위치는 접근 경로(targetDir), 이름은 표시 경로 기준이다. symlink/CloudStorage에서 둘이 다를 수 있다.
export const buildZipSelectionJob = (
  paths: string[],
  panel: PanelPathLike,
  distribution = false
): JobSubmission => ({
  kind: "zipSelection",
  paths,
  targetDir: getPanelAccessPath(panel),
  archiveName: getArchiveStem(getPanelDisplayPath(panel)),
  ...(distribution ? { distribution: true } : {}),
});

export const buildZipDirectoryJob = (
  path: string,
  distribution = false
): JobSubmission => ({
  kind: "zipDirectory",
  path,
  ...(distribution ? { distribution: true } : {}),
});

export const submitZipSelectionJob = (
  client: FileOperationJobClient,
  paths: string[],
  panel: PanelPathLike,
  distribution = false
) => client.submitJob(buildZipSelectionJob(paths, panel, distribution));

export const submitZipDirectoryJob = (
  client: FileOperationJobClient,
  path: string,
  distribution = false
) => client.submitJob(buildZipDirectoryJob(path, distribution));

// overwrite는 true일 때만 필드를 넣어, 기본(덮어쓰기 안 함) payload를 그대로 유지한다.
export const buildCopyJob = ({
  sourcePaths,
  targetPath,
  keepBoth,
  overwrite,
}: SubmitCopyJobArgs): JobSubmission => ({
  kind: "copy",
  sourcePaths,
  targetPath,
  keepBoth,
  ...(overwrite ? { overwrite: true } : {}),
});

export const submitCopyJob = (
  client: FileOperationJobClient,
  args: SubmitCopyJobArgs
) => client.submitJob(buildCopyJob(args));

// 이동 작업을 제출하고 job.id로 되돌리기 정보를 미리 등록한다. 실제 완료 여부는 작업 큐가 이후에 알린다.
export const submitMoveJobWithUndo = async ({
  client,
  sourcePaths,
  targetDir,
  targetIsDirectory,
  overwrite,
}: SubmitMoveJobWithUndoArgs) => {
  const job = await client.submitJob({
    kind: "move",
    sourcePaths,
    targetDir,
    ...(overwrite ? { overwrite: true } : {}),
  });

  // 덮어쓰기·폴더 합치기는 이전 상태를 되살릴 수 없으므로 되돌리기에 등록하지 않는다.
  // 이전 기록이 대신 되돌려지지 않게 함께 비운다.
  if (overwrite) {
    useFileOperationUndoStore.getState().clearLastOperation();
  } else if (job?.id) {
    useFileOperationUndoStore.getState().registerPendingMoveUndo(
      job.id,
      buildMoveUndoEntries(sourcePaths, targetDir, { targetIsDirectory })
    );
  }

  return job;
};

// 되돌리기 후 갱신할 폴더: 원래 위치와 현재 위치의 부모 폴더를 중복 없이 모은다.
export const getUndoRefreshDirectories = (
  operation: FileOperationUndoOperation
) =>
  Array.from(
    new Set(
      operation.entries.flatMap((entry) => [
        getPathDirectoryName(entry.originalPath),
        getPathDirectoryName(entry.currentPath),
      ])
    )
  );

// 이동한 순서의 역순으로 항목을 원래 위치로 되돌리고, 성공하면 undo 기록을 비운다. 갱신할 폴더 목록을 반환한다.
export const undoFileOperation = async (
  client: FileOperationMoveClient,
  operation: FileOperationUndoOperation
) => {
  const refreshDirectories = getUndoRefreshDirectories(operation);

  if (operation.kind === "rename" && operation.entries.length > 1) {
    await client.applyBatchRename(
      operation.entries.map((entry) => ({
        oldPath: entry.currentPath,
        newPath: entry.originalPath,
      }))
    );
    useFileOperationUndoStore.getState().clearLastOperation();
    return refreshDirectories;
  }

  for (const entry of [...operation.entries].reverse()) {
    await client.moveFiles([entry.currentPath], entry.originalPath);
  }

  useFileOperationUndoStore.getState().clearLastOperation();
  return refreshDirectories;
};
