import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFileOperationUndoStore } from "../store/fileOperationUndoStore";
import {
  buildCopyJob,
  buildZipSelectionJob,
  getUndoRefreshDirectories,
  submitMoveJobWithUndo,
  undoFileOperation,
} from "./fileOperationJobs";

beforeEach(() => {
  useFileOperationUndoStore.setState(useFileOperationUndoStore.getInitialState());
});

describe("fileOperationJobs", () => {
  it("builds ZIP selection jobs from panel path semantics", () => {
    expect(
      buildZipSelectionJob(["/source/a.txt"], {
        currentPath: "/Users/me/Dropbox",
        resolvedPath: "/Users/me/Library/CloudStorage/Dropbox",
      })
    ).toEqual({
      kind: "zipSelection",
      paths: ["/source/a.txt"],
      targetDir: "/Users/me/Library/CloudStorage/Dropbox",
      archiveName: "Dropbox",
    });
  });

  it("adds overwrite only when requested for copy jobs", () => {
    expect(
      buildCopyJob({
        sourcePaths: ["/source/a.txt"],
        targetPath: "/target",
        keepBoth: true,
      })
    ).toEqual({
      kind: "copy",
      sourcePaths: ["/source/a.txt"],
      targetPath: "/target",
      keepBoth: true,
    });

    expect(
      buildCopyJob({
        sourcePaths: ["/source/a.txt"],
        targetPath: "/target",
        overwrite: true,
      })
    ).toMatchObject({ overwrite: true });
  });

  it("registers undo metadata when a move job is accepted", async () => {
    const submitJob = vi.fn().mockResolvedValue({
      id: "job-1",
      kind: "move",
      status: "queued",
      createdAt: 1,
      updatedAt: 1,
      progress: { current: 0, total: 1, currentFile: "", unit: "items" },
    });

    await submitMoveJobWithUndo({
      client: { submitJob },
      sourcePaths: ["/source/a.txt"],
      targetDir: "/target",
      targetIsDirectory: true,
    });

    expect(submitJob).toHaveBeenCalledWith({
      kind: "move",
      sourcePaths: ["/source/a.txt"],
      targetDir: "/target",
    });
    expect(useFileOperationUndoStore.getState().pendingMoveOperations["job-1"])
      .toMatchObject({
        kind: "move",
        entries: [{ originalPath: "/source/a.txt", currentPath: "/target/a.txt" }],
      });
  });

  it("passes overwrite intent through move jobs", async () => {
    const submitJob = vi.fn().mockResolvedValue({
      id: "job-1",
      kind: "move",
      status: "queued",
      createdAt: 1,
      updatedAt: 1,
      progress: { current: 0, total: 1, currentFile: "", unit: "items" },
    });

    // 이전 이동 기록이 남아 있으면 Cmd+Z가 엉뚱한 파일을 되돌린다
    useFileOperationUndoStore.setState({
      lastOperation: {
        id: "old",
        kind: "move",
        createdAt: 1,
        entries: [{ originalPath: "/old/x.txt", currentPath: "/new/x.txt" }],
      },
    });

    await submitMoveJobWithUndo({
      client: { submitJob },
      sourcePaths: ["/source/a.txt"],
      targetDir: "/target",
      targetIsDirectory: true,
      overwrite: true,
    });

    expect(useFileOperationUndoStore.getState().lastOperation).toBeNull();
    expect(useFileOperationUndoStore.getState().pendingMoveOperations).toEqual({});

    expect(submitJob).toHaveBeenCalledWith({
      kind: "move",
      sourcePaths: ["/source/a.txt"],
      targetDir: "/target",
      overwrite: true,
    });
  });

  it("undoes file operations in reverse order and reports refresh directories", async () => {
    const operation = {
      id: "move-1",
      kind: "move" as const,
      createdAt: 1,
      entries: [
        { originalPath: "/source/a.txt", currentPath: "/target/a.txt" },
        { originalPath: "/source/b.txt", currentPath: "/target/b.txt" },
      ],
    };
    const moveFiles = vi.fn().mockResolvedValue(undefined);
    useFileOperationUndoStore.setState({ lastOperation: operation });

    await expect(
      undoFileOperation({ moveFiles, applyBatchRename: vi.fn() }, operation)
    ).resolves.toEqual(
      ["/source", "/target"]
    );

    expect(moveFiles).toHaveBeenNthCalledWith(1, ["/target/b.txt"], "/source/b.txt");
    expect(moveFiles).toHaveBeenNthCalledWith(2, ["/target/a.txt"], "/source/a.txt");
    expect(useFileOperationUndoStore.getState().lastOperation).toBeNull();
  });

  it("undoes a batch rename with one applyBatchRename call so swaps stay safe", async () => {
    const operation = {
      id: "rename-1",
      kind: "rename" as const,
      createdAt: 1,
      entries: [
        { originalPath: "/dir/a.txt", currentPath: "/dir/b.txt" },
        { originalPath: "/dir/b.txt", currentPath: "/dir/a.txt" },
      ],
    };
    const moveFiles = vi.fn();
    const applyBatchRename = vi.fn().mockResolvedValue(undefined);
    useFileOperationUndoStore.setState({ lastOperation: operation });

    await expect(
      undoFileOperation({ moveFiles, applyBatchRename }, operation)
    ).resolves.toEqual(["/dir"]);

    expect(applyBatchRename).toHaveBeenCalledWith([
      { oldPath: "/dir/b.txt", newPath: "/dir/a.txt" },
      { oldPath: "/dir/a.txt", newPath: "/dir/b.txt" },
    ]);
    expect(moveFiles).not.toHaveBeenCalled();
    expect(useFileOperationUndoStore.getState().lastOperation).toBeNull();
  });

  it("keeps the undo record when the batch rename undo fails", async () => {
    const operation = {
      id: "rename-2",
      kind: "rename" as const,
      createdAt: 1,
      entries: [
        { originalPath: "/dir/a.txt", currentPath: "/dir/x.txt" },
        { originalPath: "/dir/b.txt", currentPath: "/dir/y.txt" },
      ],
    };
    useFileOperationUndoStore.setState({ lastOperation: operation });

    await expect(
      undoFileOperation(
        { moveFiles: vi.fn(), applyBatchRename: vi.fn().mockRejectedValue(new Error("fail")) },
        operation
      )
    ).rejects.toThrow("fail");

    expect(useFileOperationUndoStore.getState().lastOperation).toEqual(operation);
  });

  it("deduplicates directories to refresh after undo", () => {
    expect(
      getUndoRefreshDirectories({
        id: "move-1",
        kind: "move",
        createdAt: 1,
        entries: [
          { originalPath: "/source/a.txt", currentPath: "/target/a.txt" },
          { originalPath: "/source/b.txt", currentPath: "/target/b.txt" },
        ],
      })
    ).toEqual(["/source", "/target"]);
  });
});
