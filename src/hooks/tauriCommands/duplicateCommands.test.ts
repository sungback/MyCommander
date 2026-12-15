import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.hoisted(() => vi.fn());
const mockListen = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

import { duplicateCommands } from "./duplicateCommands";

describe("duplicateCommands", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockListen.mockReset();
  });

  it("passes snake_case fields to find_duplicate_files", async () => {
    mockInvoke.mockResolvedValue({ groups: [], scannedFiles: 0, skippedCount: 0, wastedBytes: 0 });

    await duplicateCommands.findDuplicateFiles(
      "/root",
      { minSizeBytes: 2048, includeHidden: true },
      "job-1"
    );

    expect(mockInvoke).toHaveBeenCalledWith("find_duplicate_files", {
      root_path: "/root",
      min_size_bytes: 2048,
      include_hidden: true,
      job_id: "job-1",
    });
  });

  it("cancels by job id", async () => {
    mockInvoke.mockResolvedValue(undefined);

    await duplicateCommands.cancelFindDuplicates("job-1");

    expect(mockInvoke).toHaveBeenCalledWith("cancel_find_duplicates", { job_id: "job-1" });
  });

  it("forwards progress payloads and returns the unlisten function", async () => {
    const unlisten = vi.fn();
    mockListen.mockImplementation(async (_name: string, callback: (event: unknown) => void) => {
      callback({ payload: { jobId: "job-1", stage: "scan" } });
      return unlisten;
    });
    const handler = vi.fn();

    const dispose = await duplicateCommands.onDuplicatesProgress(handler);

    expect(mockListen).toHaveBeenCalledWith("duplicates-progress", expect.any(Function));
    expect(handler).toHaveBeenCalledWith({ jobId: "job-1", stage: "scan" });
    expect(dispose).toBe(unlisten);
  });
});
