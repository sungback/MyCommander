import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readFileContent: vi.fn(),
  computeChecksums: vi.fn(),
}));

vi.mock("../../hooks/useFileSystem", () => {
  // 실제 useFileSystem처럼 매번 같은 객체를 돌려준다.
  const fileSystem = {
    readFileContent: mocks.readFileContent,
    computeChecksums: mocks.computeChecksums,
  };
  return {
    useFileSystem: () => fileSystem,
    getErrorMessage: (error: unknown, fallback: string) =>
      error instanceof Error ? error.message : fallback,
  };
});

import { useDialogStore } from "../../store/dialogStore";
import { FileCompareDialog } from "./FileCompareDialog";

const targets = {
  leftPath: "/l/a.txt",
  rightPath: "/r/a.txt",
  leftName: "a.txt",
  rightName: "a.txt",
};

const openDialog = () => {
  act(() => {
    useDialogStore.getState().openFileCompareDialog(targets);
  });
};

describe("FileCompareDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDialogStore.getState().closeDialog();
  });

  it("renders nothing while closed and does not read files", () => {
    render(<FileCompareDialog />);
    expect(screen.queryByText("Compare Files")).not.toBeInTheDocument();
    expect(mocks.readFileContent).not.toHaveBeenCalled();
  });

  it("shows added, removed and changed lines side by side", async () => {
    mocks.readFileContent.mockImplementation(async (path: string) =>
      path === targets.leftPath ? "one\ntwo\nthree\n" : "one\nTWO\nthree\nfour\n"
    );
    render(<FileCompareDialog />);
    openDialog();

    expect(await screen.findByText(/추가 1줄 · 삭제 0줄 · 수정 1줄/)).toBeInTheDocument();
    expect(screen.getByText("two")).toBeInTheDocument();
    expect(screen.getByText("TWO")).toBeInTheDocument();
    expect(screen.getByText("four")).toBeInTheDocument();
    expect(mocks.readFileContent).toHaveBeenCalledWith(targets.leftPath, 5 * 1024 * 1024);
    expect(mocks.readFileContent).toHaveBeenCalledWith(targets.rightPath, 5 * 1024 * 1024);
  });

  it("reports identical files", async () => {
    mocks.readFileContent.mockResolvedValue("same\n");
    render(<FileCompareDialog />);
    openDialog();

    expect(await screen.findByText("두 파일의 내용이 같습니다.")).toBeInTheDocument();
  });

  it("falls back to a hash comparison for binary files", async () => {
    mocks.readFileContent.mockResolvedValue("a" + String.fromCharCode(0) + "b");
    mocks.computeChecksums.mockResolvedValue([
      { path: targets.leftPath, name: "a", hashes: [{ algorithm: "sha256", value: "aaaa" }], error: null },
      { path: targets.rightPath, name: "a", hashes: [{ algorithm: "sha256", value: "bbbb" }], error: null },
    ]);
    render(<FileCompareDialog />);
    openDialog();

    expect(await screen.findByText("두 파일의 내용이 다릅니다.")).toBeInTheDocument();
    expect(screen.getByText(/바이너리 파일이라 줄 단위 비교를 할 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByText(/aaaa/)).toBeInTheDocument();
  });

  it("shows an error when neither text nor hash comparison works", async () => {
    mocks.readFileContent.mockRejectedValue(new Error("denied"));
    mocks.computeChecksums.mockRejectedValue(new Error("hash failed"));
    render(<FileCompareDialog />);
    openDialog();

    expect(await screen.findByRole("alert")).toHaveTextContent("hash failed");
  });

  it("closes with the Close button", async () => {
    mocks.readFileContent.mockResolvedValue("x\n");
    render(<FileCompareDialog />);
    openDialog();
    await screen.findByText("두 파일의 내용이 같습니다.");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(useDialogStore.getState().openDialog).toBeNull();
    });
    expect(useDialogStore.getState().fileCompareTargets).toBeNull();
  });
});
