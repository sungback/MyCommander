// 폴더 아래의 중복 파일을 찾아 보여 주고, 고른 파일을 휴지통으로 보내는 대화상자.
// 삭제는 기존 휴지통 삭제 작업을 쓰며 영구 삭제는 지원하지 않는다. 그룹마다 최소 한 파일은 항상 남긴다.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BaseDialog } from "../BaseDialog";
import { getErrorMessage, useFileSystem } from "../../../hooks/useFileSystem";
import {
  DUPLICATES_CANCELLED_ERROR,
  type DuplicateScanResult,
  type DuplicatesProgress,
} from "../../../hooks/tauriCommands/duplicateCommands";
import {
  canMark,
  getDeletionPaths,
  markAllExceptKeeper,
  sumMarkedBytes,
  toggleMark,
  type KeepRule,
} from "../../../features/duplicateSelection";
import { useDialogStore } from "../../../store/dialogStore";
import { useJobStore } from "../../../store/jobStore";
import { usePanelStore } from "../../../store/panelStore";
import { formatDate, formatSize } from "../../../utils/format";
import { getPanelAccessPath, getPanelDisplayPath } from "../../../utils/panelPath";

// 화면에 그리는 그룹 수의 상한. 낭비 용량이 큰 그룹부터 보여 주고, 표시한 그룹만 선택·삭제 대상이 된다.
const MAX_DISPLAYED_GROUPS = 200;

const MIN_SIZE_OPTIONS = [
  { label: "1KB 이상", bytes: 1024 },
  { label: "100KB 이상", bytes: 100 * 1024 },
  { label: "1MB 이상", bytes: 1024 * 1024 },
  { label: "10MB 이상", bytes: 10 * 1024 * 1024 },
];

const KEEP_RULE_OPTIONS: { rule: KeepRule; label: string }[] = [
  { rule: "newest", label: "가장 최근 수정본만 남김" },
  { rule: "oldest", label: "가장 오래된 것만 남김" },
  { rule: "shortest-path", label: "경로가 가장 짧은 것만 남김" },
];

const STAGE_LABEL: Record<DuplicatesProgress["stage"], string> = {
  scan: "폴더를 살펴보는 중",
  prefix: "앞부분을 비교하는 중",
  hash: "전체 내용을 비교하는 중",
};

type Phase = "idle" | "running" | "result" | "confirm";

// 백엔드 작업 id. 진행 이벤트와 취소 요청을 이 id로 구분한다.
let jobCounter = 0;
const nextJobId = () => `duplicates-${Date.now()}-${jobCounter++}`;

// 시작 폴더 기준의 상대 경로로 줄여 좁은 대화상자에서도 구분되게 한다.
const toRelativePath = (path: string, root: string) => {
  const trimmedRoot = root.replace(/[\\/]+$/, "");
  return path.startsWith(trimmedRoot) && path.length > trimmedRoot.length + 1
    ? path.slice(trimmedRoot.length + 1)
    : path;
};

const getActivePanel = () => {
  const state = usePanelStore.getState();
  return state.activePanel === "left" ? state.leftPanel : state.rightPanel;
};

const ProgressLine: React.FC<{ progress: DuplicatesProgress | null }> = ({ progress }) => {
  if (!progress) {
    return null;
  }
  const hasCount = progress.filesTotal > 0;
  const percent =
    progress.bytesTotal > 0
      ? Math.min(100, Math.floor((progress.bytesDone / progress.bytesTotal) * 100))
      : 0;
  return (
    <div className="space-y-1 text-xs">
      <div className="break-all text-text-secondary">
        {STAGE_LABEL[progress.stage]}
        {hasCount ? ` · ${progress.filesDone}/${progress.filesTotal}` : ` · ${progress.filesDone}개`}
        {progress.currentName ? ` · ${progress.currentName}` : ""}
      </div>
      {progress.stage !== "scan" ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 w-full rounded bg-bg-secondary overflow-hidden"
        >
          <div className="h-full bg-accent-color" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
};

/** 중복 파일 찾기 대화상자. dialogStore의 "duplicates"로 열고, 시작 폴더는 열 때의 활성 패널 폴더이다. */
export const DuplicateFinderDialog: React.FC = () => {
  const isOpen = useDialogStore((state) => state.openDialog === "duplicates");
  const closeDialog = useDialogStore((state) => state.closeDialog);
  const fs = useFileSystem();

  const [rootPath, setRootPath] = useState("");
  const [displayPath, setDisplayPath] = useState("");
  const [minSizeBytes, setMinSizeBytes] = useState(MIN_SIZE_OPTIONS[0].bytes);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [keepRule, setKeepRule] = useState<KeepRule>("newest");
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [marks, setMarks] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<DuplicatesProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 삭제 확인창을 연 시점의 대상. 이후 표시가 바뀌어도 이 목록만 보낸다.
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const jobIdRef = useRef<string | null>(null);
  // 닫았다가 다시 열 때 이전 실행의 결과가 섞이지 않게 실행 번호로 구분한다.
  const runTokenRef = useRef(0);

  const groups = result ? result.groups.slice(0, MAX_DISPLAYED_GROUPS) : [];

  // 실행 중인 작업(jobIdRef)의 진행 이벤트만 받아 표시한다.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void fs
      .onDuplicatesProgress((next) => {
        if (next.jobId === jobIdRef.current) {
          setProgress(next);
        }
      })
      .then((dispose) => {
        if (cancelled) {
          dispose();
        } else {
          unlisten = dispose;
        }
      })
      .catch((listenError) => {
        console.error("Failed to listen duplicates progress:", listenError);
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [fs, isOpen]);

  // 대화상자가 열릴 때마다 상태를 초기화하고 시작 폴더를 정한다.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    runTokenRef.current += 1;
    const panel = getActivePanel();
    setRootPath(getPanelAccessPath(panel));
    setDisplayPath(getPanelDisplayPath(panel));
    setPhase("idle");
    setResult(null);
    setMarks(new Set());
    setProgress(null);
    setError(null);
    setIsSubmitting(false);
    setPendingPaths([]);
  }, [isOpen]);

  // 실행 번호를 올려 늦게 도착하는 결과를 무시하고, 백엔드 작업도 취소한다.
  const cancelRunning = useCallback(() => {
    runTokenRef.current += 1;
    const jobId = jobIdRef.current;
    jobIdRef.current = null;
    if (jobId) {
      void fs.cancelFindDuplicates(jobId).catch((cancelError) => {
        console.error("Failed to cancel duplicate search:", cancelError);
      });
    }
  }, [fs]);

  const handleClose = useCallback(() => {
    cancelRunning();
    closeDialog();
  }, [cancelRunning, closeDialog]);

  const runSearch = useCallback(async () => {
    if (!rootPath) {
      return;
    }
    const token = ++runTokenRef.current;
    const jobId = nextJobId();
    jobIdRef.current = jobId;
    setPhase("running");
    setResult(null);
    setMarks(new Set());
    setError(null);
    setProgress(null);
    try {
      const found = await fs.findDuplicateFiles(rootPath, { minSizeBytes, includeHidden }, jobId);
      if (token === runTokenRef.current) {
        setResult(found);
        setPhase("result");
      }
    } catch (runError) {
      const message = getErrorMessage(runError, "중복 파일을 찾지 못했습니다.");
      // 사용자가 취소한 경우는 오류로 보이지 않게 한다.
      if (token === runTokenRef.current && message !== DUPLICATES_CANCELLED_ERROR) {
        setError(message);
        setPhase("idle");
      }
    } finally {
      if (token === runTokenRef.current) {
        jobIdRef.current = null;
        setProgress(null);
      }
    }
  }, [fs, includeHidden, minSizeBytes, rootPath]);

  // 확인창 없이 바로 지우지 않는다. 삭제 대상은 이 시점에 고정한다.
  const openConfirm = () => {
    const paths = getDeletionPaths(groups, marks);
    if (paths.length === 0) {
      return;
    }
    setPendingPaths(paths);
    setError(null);
    setPhase("confirm");
  };

  // 휴지통 이동만 요청한다. 실패해도 영구 삭제로 바꾸지 않고 오류를 보여 준다.
  const submitTrash = async () => {
    if (pendingPaths.length === 0) {
      return;
    }
    try {
      setIsSubmitting(true);
      setError(null);
      const job = await fs.submitJob({ kind: "delete", paths: pendingPaths, permanent: false });
      useJobStore.getState().upsertJob(job);
      useDialogStore.getState().setOpenDialog("progress");
    } catch (submitError) {
      console.error(submitError);
      setError(getErrorMessage(submitError, "휴지통으로 이동하지 못했습니다."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const markedCount = getDeletionPaths(groups, marks).length;
  const markedBytes = sumMarkedBytes(groups, marks);

  const handleSubmit = () => {
    if (isSubmitting) return;
    if (phase === "idle") {
      void runSearch();
    } else if (phase === "result" && markedCount > 0) {
      openConfirm();
    } else if (phase === "confirm") {
      void submitTrash();
    } else if (phase === "result") {
      handleClose();
    }
  };

  const submitLabel =
    phase === "running"
      ? "검색 중..."
      : phase === "idle"
        ? "검색"
        : phase === "confirm"
          ? "휴지통으로 이동"
          : markedCount > 0
            ? `선택한 ${markedCount}개 정리`
            : "닫기";

  return (
    <BaseDialog
      isOpen={isOpen}
      onClose={handleClose}
      onSubmit={handleSubmit}
      title="중복 파일 찾기"
      submitLabel={submitLabel}
      errorMessage={error}
      isSubmitting={isSubmitting}
    >
      <div className="text-xs text-text-secondary break-all">{displayPath}</div>

      {phase === "idle" || phase === "running" ? (
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1">
              크기
              <select
                value={minSizeBytes}
                disabled={phase === "running"}
                onChange={(event) => setMinSizeBytes(Number(event.target.value))}
                className="bg-bg-secondary border border-border-color rounded px-1 py-0.5"
              >
                {MIN_SIZE_OPTIONS.map((option) => (
                  <option key={option.bytes} value={option.bytes}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHidden}
                disabled={phase === "running"}
                onChange={(event) => setIncludeHidden(event.target.checked)}
              />
              숨김 파일 포함
            </label>
          </div>
          <p className="text-xs text-text-secondary">
            하위 폴더까지 찾습니다. 바로가기(심볼릭 링크)·하드링크·클라우드 폴더는 건너뜁니다.
          </p>
          {phase === "running" ? <ProgressLine progress={progress} /> : null}
        </>
      ) : null}

      {phase === "result" && result ? (
        <>
          <div className="text-xs">
            {groups.length === 0
              ? "중복 파일이 없습니다."
              : `중복 그룹 ${result.groups.length}개 · 줄일 수 있는 용량 ${formatSize(result.wastedBytes)}`}
            {result.groups.length > groups.length
              ? ` (낭비 용량 상위 ${groups.length}개 그룹만 표시)`
              : ""}
            {result.skippedCount > 0 ? ` · 읽지 못한 항목 ${result.skippedCount}개` : ""}
          </div>
          {groups.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="남길 파일 기준"
                  value={keepRule}
                  onChange={(event) => setKeepRule(event.target.value as KeepRule)}
                  className="bg-bg-secondary border border-border-color rounded px-1 py-0.5"
                >
                  {KEEP_RULE_OPTIONS.map((option) => (
                    <option key={option.rule} value={option.rule}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setMarks(markAllExceptKeeper(groups, keepRule))}
                  className="px-2 py-0.5 rounded bg-bg-secondary hover:bg-bg-hover border border-border-color"
                >
                  자동 선택
                </button>
                <button
                  type="button"
                  onClick={() => setMarks(new Set())}
                  className="px-2 py-0.5 rounded bg-bg-secondary hover:bg-bg-hover border border-border-color"
                >
                  선택 해제
                </button>
              </div>
              <div className="max-h-64 overflow-auto space-y-3 text-xs select-text">
                {groups.map((group, groupIndex) => (
                  <div key={group.files[0].path}>
                    <div className="font-medium">
                      그룹 {groupIndex + 1} · {formatSize(group.size)} × {group.files.length}개
                    </div>
                    {group.files.map((file) => (
                      <label
                        key={file.path}
                        className="flex items-start gap-1.5 py-0.5 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          aria-label={`삭제 표시: ${toRelativePath(file.path, rootPath)}`}
                          checked={marks.has(file.path)}
                          disabled={!canMark(group, file.path, marks)}
                          onChange={() => setMarks((current) => toggleMark(group, file.path, current))}
                        />
                        <span className="break-all">
                          {toRelativePath(file.path, rootPath)}
                          <span className="text-text-secondary">
                            {file.modifiedMs !== null ? ` · ${formatDate(file.modifiedMs)}` : ""}
                            {!marks.has(file.path) ? " · 남김" : ""}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <div className="text-xs text-text-secondary">
                각 그룹에서 최소 한 파일은 남습니다. 표시한 파일 {markedCount}개 ·{" "}
                {formatSize(markedBytes)}
              </div>
            </>
          ) : null}
        </>
      ) : null}

      {phase === "confirm" ? (
        <>
          <p className="text-sm">
            파일 {pendingPaths.length}개({formatSize(markedBytes)})를 휴지통으로 이동합니다.
          </p>
          <p className="text-xs text-text-secondary">
            휴지통에서 되돌릴 수 있습니다. 각 그룹에서 표시하지 않은 파일은 그대로 남습니다.
          </p>
          <button
            type="button"
            onClick={() => setPhase("result")}
            disabled={isSubmitting}
            className="px-2 py-0.5 text-xs rounded bg-bg-secondary hover:bg-bg-hover border border-border-color"
          >
            목록으로 돌아가기
          </button>
        </>
      ) : null}
    </BaseDialog>
  );
};
