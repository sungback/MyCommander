// 복사·이동·압축·삭제 같은 긴 작업의 진행률을 보여 주는 대화상자. 실행 중에는 닫을 수 없다.
import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { listen } from "@tauri-apps/api/event";
import { useDialogStore } from "../../../store/dialogStore";
import { formatSize } from "../../../utils/format";
import { useFileSystem } from "../../../hooks/useFileSystem";
import { useJobStore } from "../../../store/jobStore";

// 백엔드 "fs-progress" 이벤트의 페이로드. unit이 bytes면 용량, items면 항목 수 기준이다.
interface ProgressPayload {
  operation: "copy" | "move" | "zip" | "delete";
  current: number;
  total: number;
  currentFile: string;
  unit: "items" | "bytes";
}

/** 활성 작업과 실패 작업을 보여 주는 진행률 대화상자. */
export const ProgressDialog: React.FC = () => {
  const { openDialog, closeDialog } = useDialogStore();
  const { cancelJob, clearFinishedJobs, retryJob } = useFileSystem();
  const activeJob = useJobStore((state) => state.activeJob);
  const queuedJobs = useJobStore((state) => state.queuedJobs);
  const failedJobs = useJobStore((state) => state.failedJobs);
  const finishedJobs = useJobStore((state) => state.finishedJobs);
  const clearFinishedJobsLocal = useJobStore((state) => state.clearFinishedJobsLocal);
  const upsertJob = useJobStore((state) => state.upsertJob);
  const [progress, setProgress] = useState<ProgressPayload | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isClearingFinished, setIsClearingFinished] = useState(false);
  const sessionJobIdsRef = React.useRef<Set<string>>(new Set());
  const previousOpenDialogRef = React.useRef(openDialog);

  // 이 대화상자가 열린 동안 본 작업 id만 모아, 이전에 실패한 작업이 목록에 섞이지 않게 한다.
  // 렌더 중에 갱신해 열리는 첫 렌더부터 적용한다.
  if (previousOpenDialogRef.current !== openDialog) {
    previousOpenDialogRef.current = openDialog;
    if (openDialog === "progress") {
      sessionJobIdsRef.current = new Set();
    }
  }

  if (openDialog === "progress" && activeJob) {
    sessionJobIdsRef.current.add(activeJob.id);
  }

  const sessionJobIds = sessionJobIdsRef.current;
  const dialogFailedJobs =
    sessionJobIds.size > 0
      ? failedJobs.filter((job) => sessionJobIds.has(job.id))
      : failedJobs;

  useEffect(() => {
    if (openDialog !== "progress") {
      setProgress(null);
      setIsCancelling(false);
      setIsRetrying(false);
      setIsClearingFinished(false);
      sessionJobIdsRef.current = new Set();
      return;
    }

    let cancelled = false;
    let unlistenProgress: (() => void) | undefined;

    void listen<ProgressPayload>("fs-progress", (event) => {
      if (!cancelled) {
        setProgress(event.payload);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenProgress = fn;
      }
    });

    return () => {
      cancelled = true;
      unlistenProgress?.();
    };
  }, [openDialog]);

  // 실행 중인 작업도 없고 이 세션의 실패도 없으면 자동으로 닫는다.
  useEffect(() => {
    if (openDialog !== "progress") {
      return;
    }

    const hasRunningOrQueued = Boolean(activeJob);
    const hasFailed = dialogFailedJobs.length > 0;

    if (!hasRunningOrQueued && !hasFailed) {
      closeDialog();
    }
  }, [activeJob, closeDialog, dialogFailedJobs.length, openDialog]);

  useEffect(() => {
    setProgress(null);
  }, [activeJob?.id]);

  // 큐의 복사·이동·삭제는 job-updated로만 진행률이 온다. 압축은 작업 기록에 총량이 없어 fs-progress를 쓴다.
  const shownProgress =
    activeJob && activeJob.progress.total > 0
      ? { ...activeJob.progress, operation: activeJob.kind }
      : progress;
  const isOpen = openDialog === "progress";
  const latestFailedJob =
    dialogFailedJobs.length > 0
      ? dialogFailedJobs[dialogFailedJobs.length - 1]
      : null;
  // 실행 중에는 바깥 클릭·Esc로 닫지 못한다. 중단하려면 취소 버튼을 써야 한다.
  const canDismiss = !activeJob;
  const latestOperation =
    shownProgress?.operation ??
    activeJob?.kind ??
    latestFailedJob?.kind ??
    null;
  const percent = shownProgress && shownProgress.total > 0
    ? Math.round((shownProgress.current / shownProgress.total) * 100)
    : 0;
  const operationLabel =
    latestOperation === "move"
      ? "Moving"
      : latestOperation === "delete"
        ? "Deleting"
        : latestOperation === "zip"
          ? "Compressing"
          : "Copying";
  const progressText = shownProgress
    ? shownProgress.unit === "bytes"
      ? `${formatSize(shownProgress.current)} / ${formatSize(shownProgress.total)}`
      : `${shownProgress.current} / ${shownProgress.total}`
    : "";

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && canDismiss) {
          closeDialog();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg-panel border border-border-color rounded shadow-xl w-[450px] z-50 p-4 focus:outline-none text-text-primary"
          onPointerDownOutside={(e) => {
            if (!canDismiss) {
              e.preventDefault();
            }
          }}
          onEscapeKeyDown={(e) => {
            if (!canDismiss) {
              e.preventDefault();
            }
          }}
        >
          <Dialog.Description className="sr-only">
            Displays progress for long-running file system operations.
          </Dialog.Description>
          <Dialog.Title className="text-sm font-bold border-b border-border-color pb-2 mb-4">
            {operationLabel} Files...
          </Dialog.Title>

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span className="truncate max-w-[340px]">
                {shownProgress ? (
                  <span className="text-text-primary font-mono">{shownProgress.currentFile}</span>
                ) : (
                  activeJob?.progress.currentFile || "Preparing..."
                )}
              </span>
              <span className="shrink-0 ml-2">{progressText}</span>
            </div>

            <div className="w-full bg-bg-secondary rounded-full h-2 overflow-hidden">
              <div
                className="bg-accent-color h-2 rounded-full transition-all duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>

            <p className="text-xs text-text-secondary text-right">{percent}%</p>

            <div className="flex items-center justify-between text-[11px] text-text-secondary">
              <span>Queued: {queuedJobs.length}</span>
              <span>Failed: {dialogFailedJobs.length}</span>
            </div>

            {latestFailedJob ? (
              <div className="rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-text-secondary">
                <span className="block font-medium text-text-primary">
                  Last failed job: {latestFailedJob.kind}
                </span>
                {latestFailedJob.error ? (
                  <span className="block mt-1 break-words text-red-400">
                    {latestFailedJob.error}
                  </span>
                ) : null}
              </div>
            ) : null}

            {activeJob || latestFailedJob || finishedJobs.length > 0 ? (
              <div className="flex justify-end gap-2 pt-1">
                {latestFailedJob ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (isRetrying) {
                        return;
                      }

                      setIsRetrying(true);
                      void retryJob(latestFailedJob.id)
                        .then((job) => {
                          upsertJob(job);
                        })
                        .finally(() => {
                          setIsRetrying(false);
                        });
                    }}
                    disabled={isRetrying}
                    className="rounded-md border border-border-color bg-bg-secondary px-3 py-1.5 text-xs text-text-primary transition-colors hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isRetrying ? "Retrying..." : "Retry failed"}
                  </button>
                ) : null}
                {finishedJobs.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (isClearingFinished) {
                        return;
                      }

                      setIsClearingFinished(true);
                      void clearFinishedJobs()
                        .then(() => {
                          clearFinishedJobsLocal();
                        })
                        .finally(() => {
                          setIsClearingFinished(false);
                        });
                    }}
                    disabled={isClearingFinished}
                    className="rounded-md border border-border-color bg-bg-secondary px-3 py-1.5 text-xs text-text-primary transition-colors hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isClearingFinished ? "Clearing..." : "Clear finished"}
                  </button>
                ) : null}
                {activeJob ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (isCancelling) {
                        return;
                      }

                      setIsCancelling(true);
                      void cancelJob(activeJob.id)
                        .then((job) => {
                          upsertJob(job);
                        })
                        .finally(() => {
                          setIsCancelling(false);
                        });
                    }}
                    disabled={isCancelling}
                    className="rounded-md border border-border-color bg-bg-secondary px-3 py-1.5 text-xs text-text-primary transition-colors hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isCancelling ? "Cancelling..." : "Cancel"}
                  </button>
                ) : null}
                {canDismiss ? (
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-md border border-border-color bg-bg-secondary px-3 py-1.5 text-xs text-text-primary transition-colors hover:bg-bg-hover"
                  >
                    Close
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
