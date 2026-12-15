import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findDuplicateFiles: vi.fn(),
  cancelFindDuplicates: vi.fn(),
  onDuplicatesProgress: vi.fn(),
  submitJob: vi.fn(),
  upsertJob: vi.fn(),
  progressHandler: null as null | ((progress: unknown) => void),
  panel: {} as Record<string, unknown>,
}));

vi.mock("../../../hooks/useFileSystem", () => {
  // 실제 useFileSystem처럼 매번 같은 객체를 돌려준다. 새 객체를 주면 진행 구독이 렌더마다 다시 걸린다.
  const fileSystem = {
    findDuplicateFiles: mocks.findDuplicateFiles,
    cancelFindDuplicates: mocks.cancelFindDuplicates,
    onDuplicatesProgress: mocks.onDuplicatesProgress,
    submitJob: mocks.submitJob,
  };
  return {
    useFileSystem: () => fileSystem,
    getErrorMessage: (error: unknown, fallback: string) =>
      typeof error === "string" ? error : fallback,
  };
});
vi.mock("../../../store/panelStore", () => ({
  usePanelStore: { getState: () => mocks.panel },
}));
vi.mock("../../../store/jobStore", () => ({
  useJobStore: { getState: () => ({ upsertJob: mocks.upsertJob }) },
}));

import { useDialogStore } from "../../../store/dialogStore";
import { DuplicateFinderDialog } from "./DuplicateFinderDialog";

const result = {
  groups: [
    {
      size: 2048,
      files: [
        { path: "/root/a.txt", name: "a.txt", modifiedMs: 1000 },
        { path: "/root/sub/b.txt", name: "b.txt", modifiedMs: 2000 },
        { path: "/root/c.txt", name: "c.txt", modifiedMs: 500 },
      ],
    },
  ],
  scannedFiles: 10,
  skippedCount: 1,
  wastedBytes: 4096,
};

const openDialog = async () => {
  render(<DuplicateFinderDialog />);
  act(() => useDialogStore.getState().openDuplicatesDialog());
  await screen.findByText("/shown/root");
  await waitFor(() => expect(mocks.progressHandler).not.toBeNull());
};

const search = async () => {
  fireEvent.click(screen.getByRole("button", { name: "검색" }));
  await screen.findByText(/중복 그룹 1개/);
};

describe("DuplicateFinderDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDialogStore.getState().closeDialog();
    mocks.progressHandler = null;
    mocks.cancelFindDuplicates.mockResolvedValue(undefined);
    mocks.panel = {
      activePanel: "left",
      leftPanel: { currentPath: "/shown/root", resolvedPath: "/root" },
      rightPanel: { currentPath: "/other", resolvedPath: "" },
    };
    mocks.onDuplicatesProgress.mockImplementation(async (handler: (progress: unknown) => void) => {
      mocks.progressHandler = handler;
      return () => {
        mocks.progressHandler = null;
      };
    });
  });

  it("searches the active panel's access path with default options and lists groups", async () => {
    mocks.findDuplicateFiles.mockResolvedValue(result);
    await openDialog();

    await search();

    expect(mocks.findDuplicateFiles).toHaveBeenCalledWith(
      "/root",
      { minSizeBytes: 1024, includeHidden: false },
      expect.stringMatching(/^duplicates-/)
    );
    expect(screen.getByText(/읽지 못한 항목 1개/)).toBeTruthy();
    expect(screen.getByLabelText("삭제 표시: sub/b.txt")).toBeTruthy();
  });

  it("auto-select keeps exactly one file per group and blocks marking the last one", async () => {
    mocks.findDuplicateFiles.mockResolvedValue(result);
    await openDialog();
    await search();

    fireEvent.click(screen.getByRole("button", { name: "자동 선택" }));

    // 기본 기준은 가장 최근 수정본(sub/b.txt)을 남긴다.
    expect((screen.getByLabelText("삭제 표시: a.txt") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("삭제 표시: c.txt") as HTMLInputElement).checked).toBe(true);
    const keeper = screen.getByLabelText("삭제 표시: sub/b.txt") as HTMLInputElement;
    expect(keeper.checked).toBe(false);
    expect(keeper.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "선택한 2개 정리" })).toBeTruthy();
  });

  it("moves only the confirmed paths to the trash and never requests permanent deletion", async () => {
    mocks.findDuplicateFiles.mockResolvedValue(result);
    mocks.submitJob.mockResolvedValue({ id: "job-1" });
    await openDialog();
    await search();
    fireEvent.click(screen.getByRole("button", { name: "자동 선택" }));

    fireEvent.click(screen.getByRole("button", { name: "선택한 2개 정리" }));
    expect(await screen.findByText(/휴지통으로 이동합니다/)).toBeTruthy();
    expect(mocks.submitJob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "휴지통으로 이동" }));

    await waitFor(() => expect(mocks.submitJob).toHaveBeenCalledTimes(1));
    expect(mocks.submitJob).toHaveBeenCalledWith({
      kind: "delete",
      paths: ["/root/a.txt", "/root/c.txt"],
      permanent: false,
    });
    expect(mocks.upsertJob).toHaveBeenCalledWith({ id: "job-1" });
    expect(useDialogStore.getState().openDialog).toBe("progress");
  });

  it("stays open with an error when the trash request fails", async () => {
    mocks.findDuplicateFiles.mockResolvedValue(result);
    mocks.submitJob.mockRejectedValue("trash unavailable");
    await openDialog();
    await search();
    fireEvent.click(screen.getByRole("button", { name: "자동 선택" }));
    fireEvent.click(screen.getByRole("button", { name: "선택한 2개 정리" }));

    fireEvent.click(await screen.findByRole("button", { name: "휴지통으로 이동" }));

    expect(await screen.findByText("trash unavailable")).toBeTruthy();
    expect(mocks.submitJob).toHaveBeenCalledTimes(1);
    expect(useDialogStore.getState().openDialog).toBe("duplicates");
  });

  it("shows progress of the running job only and cancels the job on close", async () => {
    mocks.findDuplicateFiles.mockImplementation(() => new Promise(() => undefined));
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(mocks.findDuplicateFiles).toHaveBeenCalled());
    const jobId = mocks.findDuplicateFiles.mock.calls[0][2] as string;

    act(() =>
      mocks.progressHandler?.({
        jobId: "other",
        stage: "hash",
        filesDone: 1,
        filesTotal: 2,
        currentName: "other.bin",
        bytesDone: 1,
        bytesTotal: 2,
      })
    );
    expect(screen.queryByText(/other\.bin/)).toBeNull();

    act(() =>
      mocks.progressHandler?.({
        jobId,
        stage: "hash",
        filesDone: 1,
        filesTotal: 4,
        currentName: "big.bin",
        bytesDone: 50,
        bytesTotal: 200,
      })
    );
    expect(await screen.findByText(/전체 내용을 비교하는 중 · 1\/4 · big\.bin/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mocks.cancelFindDuplicates).toHaveBeenCalledWith(jobId);
    expect(useDialogStore.getState().openDialog).toBeNull();
  });

  it("does not show a cancelled search as an error", async () => {
    mocks.findDuplicateFiles.mockRejectedValue("cancelled");
    await openDialog();

    fireEvent.click(screen.getByRole("button", { name: "검색" }));

    await waitFor(() => expect(mocks.findDuplicateFiles).toHaveBeenCalled());
    expect(screen.queryByText("cancelled")).toBeNull();
  });
});
