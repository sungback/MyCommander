// 백엔드 작업 큐 상태를 앱에 연결한다: 시작 시 복원, job-updated 수신, 작업 종료 후 패널 갱신.
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { useFileSystem } from "./useFileSystem";
import { useFileOperationUndoStore } from "../store/fileOperationUndoStore";
import { useJobStore } from "../store/jobStore";
import type { JobRecord } from "../types/job";
import { useDialogStore } from "../store/dialogStore";
import { showTransientToast } from "../store/toastStore";
import {
  refreshPanelsForDirectories,
  refreshPanelsForEntryPaths,
  removeDeletedPathsFromVisiblePanels,
} from "../store/panelRefresh";

/** 작업 목록을 복원하고 job-updated 이벤트로 스토어·패널·이동 되돌리기 기록을 갱신한다. */
export const useJobQueue = () => {
  const { listJobs } = useFileSystem();
  const hydrateJobs = useJobStore((state) => state.hydrateJobs);
  const upsertJob = useJobStore((state) => state.upsertJob);
  // 같은 상태의 이벤트가 반복돼도 종료 처리(패널 갱신 등)를 한 번만 하기 위해 작업별 마지막 상태를 기억한다.
  const jobStatusRef = useRef<Record<string, JobRecord["status"]>>({});

  useEffect(() => {
    let cancelled = false;
    let unlistenJobs: (() => void) | undefined;

    void listJobs()
      .then((jobs) => {
        if (!cancelled) {
          hydrateJobs(jobs);
          jobStatusRef.current = Object.fromEntries(
            jobs.map((job) => [job.id, job.status])
          );
          // 앱을 다시 켰을 때 대기/실행 중인 작업이 있으면 진행 대화상자를 연다(다른 대화상자가 없을 때만).
          const shouldOpenProgress = jobs.some(
            (job) =>
              job.status === "queued" ||
              job.status === "running"
          );

          // 재시작 전에 시작하지 못한 작업은 이번 복원에서 실패 처리됐으므로 한 번 알린다.
          const hasUnstartedJob = jobs.some(
            (job) =>
              job.error === "Not started before app restart." &&
              Date.now() - job.updatedAt < 60_000
          );
          if (hasUnstartedJob) {
            showTransientToast(
              "재시작 전에 대기 중이던 작업은 실행되지 않았습니다. 작업 센터에서 다시 시도하세요.",
              { tone: "warning" }
            );
          }

          if (shouldOpenProgress && useDialogStore.getState().openDialog === null) {
            useDialogStore.getState().setOpenDialog("progress");
          }
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to restore pending jobs:", error);
        }
      });

    void listen<JobRecord>("job-updated", (event) => {
      if (cancelled) {
        return;
      }

      const job = event.payload;
      const previousStatus = jobStatusRef.current[job.id];
      jobStatusRef.current[job.id] = job.status;
      upsertJob(job);

      const reachedTerminalState =
        previousStatus !== job.status &&
        (job.status === "completed" ||
          job.status === "failed" ||
          job.status === "cancelled");

      if (!reachedTerminalState) {
        return;
      }

      // 이동은 완료된 경우에만 되돌리기 기록을 확정하고, 실패·취소면 버린다.
      if (job.kind === "move") {
        const undoStore = useFileOperationUndoStore.getState();
        if (job.status === "completed") {
          undoStore.completePendingMoveUndo(job.id);
        } else {
          undoStore.discardPendingMoveUndo(job.id);
        }
      }

      if (!job.result) {
        return;
      }

      // 삭제는 영향 받은 항목을 먼저 패널에서 제거한 뒤 갱신한다.
      if (job.kind === "delete" && job.result.affectedEntryPaths.length > 0) {
        removeDeletedPathsFromVisiblePanels(job.result.affectedEntryPaths);
        refreshPanelsForEntryPaths(
          job.result.affectedEntryPaths,
          "delete-completed"
        );
        return;
      }

      if (job.result.affectedDirectories.length > 0) {
        refreshPanelsForDirectories(
          job.result.affectedDirectories,
          "job-completed"
        );
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenJobs = fn;
      }
    });

    return () => {
      cancelled = true;
      jobStatusRef.current = {};
      unlistenJobs?.();
    };
  }, [hydrateJobs, listJobs, upsertJob]);
};
