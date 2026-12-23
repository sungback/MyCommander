import { invoke } from "@tauri-apps/api/core";
import { JobRecord, JobSubmission } from "../../types/job";

type TauriJobSubmission =
  | {
      kind: "copy";
      source_paths: string[];
      target_path: string;
      keep_both?: boolean;
      overwrite?: boolean;
    }
  | {
      kind: "move";
      source_paths: string[];
      target_dir: string;
      overwrite?: boolean;
    }
  | {
      kind: "delete";
      paths: string[];
      permanent?: boolean;
      confirmed_path_count?: number;
    }
  | {
      kind: "zipDirectory";
      path: string;
      distribution?: boolean;
    }
  | {
      kind: "zipSelection";
      paths: string[];
      target_dir: string;
      archive_name: string;
      distribution?: boolean;
    };

const toTauriJobSubmission = (job: JobSubmission): TauriJobSubmission => {
  switch (job.kind) {
    case "copy":
      return {
        kind: "copy",
        source_paths: job.sourcePaths,
        target_path: job.targetPath,
        keep_both: job.keepBoth,
        overwrite: job.overwrite,
      };
    case "move":
      return {
        kind: "move",
        source_paths: job.sourcePaths,
        target_dir: job.targetDir,
        ...(job.overwrite ? { overwrite: true } : {}),
      };
    case "delete":
      return {
        kind: "delete",
        paths: job.paths,
        permanent: job.permanent,
        confirmed_path_count: job.permanent ? job.paths.length : undefined,
      };
    case "zipDirectory":
      return {
        kind: "zipDirectory",
        path: job.path,
        ...(job.distribution ? { distribution: true } : {}),
      };
    case "zipSelection":
      return {
        kind: "zipSelection",
        paths: job.paths,
        target_dir: job.targetDir,
        archive_name: job.archiveName,
        ...(job.distribution ? { distribution: true } : {}),
      };
  }
};

export const jobCommands = {
  submitJob: async (job: JobSubmission): Promise<JobRecord> => {
    return await invoke<JobRecord>("submit_job", { job: toTauriJobSubmission(job) });
  },

  listJobs: async (): Promise<JobRecord[]> => {
    return await invoke<JobRecord[]>("list_jobs");
  },

  cancelJob: async (jobId: string): Promise<JobRecord> => {
    return await invoke<JobRecord>("cancel_job", { job_id: jobId });
  },

  retryJob: async (jobId: string): Promise<JobRecord> => {
    return await invoke<JobRecord>("retry_job", { job_id: jobId });
  },

  clearFinishedJobs: async (): Promise<void> => {
    await invoke("clear_finished_jobs");
  },
};
