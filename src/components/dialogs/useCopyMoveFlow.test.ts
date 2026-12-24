import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCopyMoveFlow } from "./useCopyMoveFlow";
import type { DialogType } from "../../store/dialogStore";
import type { ClipboardState } from "../../store/clipboardStore";
import { useFileOperationUndoStore } from "../../store/fileOperationUndoStore";
import { useDialogStore } from "../../store/dialogStore";

const {
  mockResolveTargetPath,
  mockCheckCopyConflicts,
  mockSubmitJob,
  mockShowTransientStatusMessage,
  mockResolveConflictAction,
  mockFilterNonConflictingSourcePaths,
  mockClearClipboard,
  mockSetOpenDialog,
  mockOpenDragCopyDialog,
  mockCloseDialog,
} = vi.hoisted(() => ({
  mockResolveTargetPath: vi.fn().mockReturnValue("/target"),
  mockCheckCopyConflicts: vi.fn().mockResolvedValue([]),
  mockSubmitJob: vi.fn().mockResolvedValue(undefined),
  mockShowTransientStatusMessage: vi.fn(),
  mockResolveConflictAction: vi.fn(),
  mockFilterNonConflictingSourcePaths: vi.fn(),
  mockClearClipboard: vi.fn(),
  mockSetOpenDialog: vi.fn(),
  mockOpenDragCopyDialog: vi.fn(),
  mockCloseDialog: vi.fn(),
}));

vi.mock("./dialogTargetPath", () => ({
  resolveTargetPath: mockResolveTargetPath,
}));

vi.mock("../../hooks/useAppCommands", () => ({
  showTransientStatusMessage: mockShowTransientStatusMessage,
}));

vi.mock("./copyMoveConflict", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./copyMoveConflict")>();
  return {
    ...actual,
    resolveConflictAction: mockResolveConflictAction,
    filterNonConflictingSourcePaths: mockFilterNonConflictingSourcePaths,
  };
});

const makePanel = (path: string) => ({
  currentPath: path,
  resolvedPath: undefined as string | undefined,
  id: "left" as const,
  tabs: [],
  activeTabId: "",
  selectedItems: new Set<string>(),
  files: [],
  cursorIndex: 0,
  history: [path],
  historyIndex: 0,
  sortField: "name" as const,
  sortDirection: "asc" as const,
  lastUpdated: 0,
  pendingCursorName: null,
});

const defaultProps = () => ({
  openDialog: "copy" as DialogType,
  dragCopyRequest: null,
  dragCopyTargetPath: "",
  isPasteMode: false,
  activePanel: makePanel("/source"),
  targetPanel: makePanel("/target"),
  clipboard: null as ClipboardState | null,
  clearClipboard: mockClearClipboard,
  selectedPaths: ["/source/a.txt", "/source/b.txt"],
  inputValue: "/target",
  fs: {
    checkCopyConflicts: mockCheckCopyConflicts,
    submitJob: mockSubmitJob,
    resolvePath: vi.fn(async (path: string) => path),
    getFileAttributes: vi.fn(async () => ({ isDir: true })),
  } as unknown as ReturnType<typeof import("../../hooks/useFileSystem").useFileSystem>,
  setOpenDialog: mockSetOpenDialog,
  openDragCopyDialog: mockOpenDragCopyDialog,
  closeDialog: mockCloseDialog,
});

describe("useCopyMoveFlow", () => {
  let props: ReturnType<typeof defaultProps>;

  beforeEach(() => {
    vi.clearAllMocks();
    useFileOperationUndoStore.setState(
      useFileOperationUndoStore.getInitialState()
    );
    mockResolveTargetPath.mockReturnValue("/target");
    mockCheckCopyConflicts.mockResolvedValue([]);
    mockSubmitJob.mockResolvedValue({
      id: "job-1",
      kind: "move",
      status: "queued",
      createdAt: 1,
      updatedAt: 1,
      progress: { current: 0, total: 0, currentFile: "", unit: "items" },
      error: null,
      result: null,
    });
    mockResolveConflictAction.mockReturnValue(null);
    mockFilterNonConflictingSourcePaths.mockReturnValue([]);
    props = defaultProps();
  });

  describe("handleCopyMove — 복사", () => {
    it("충돌 없이 복사 job을 제출하고 progress 다이얼로그를 연다", async () => {
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockSetOpenDialog).toHaveBeenCalledWith("progress");
      expect(mockSubmitJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "copy", sourcePaths: props.selectedPaths })
      );
    });

    it("inputValue가 비어있으면 submitJob을 호출하지 않는다", async () => {
      props.inputValue = "";
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockSubmitJob).not.toHaveBeenCalled();
    });

    it("selectedPaths가 비어있으면 submitJob을 호출하지 않는다", async () => {
      props.selectedPaths = [];
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockSubmitJob).not.toHaveBeenCalled();
    });
  });

  describe("handleCopyMove — 이동", () => {
    it("이동 job을 제출하고 완료 토스트를 표시한다", async () => {
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(true);
      });
      expect(mockSubmitJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "move", sourcePaths: props.selectedPaths })
      );
      expect(mockShowTransientStatusMessage).toHaveBeenCalledWith(
        "이동 작업이 대기열에 추가되었습니다."
      );
    });

    it("이동 job id가 있으면 Undo 대기 정보를 등록한다", async () => {
      props.selectedPaths = ["/source/a.txt"];
      props.inputValue = "/target";
      const { result } = renderHook(() => useCopyMoveFlow(props));

      await act(async () => {
        await result.current.handleCopyMove(true);
      });

      expect(
        useFileOperationUndoStore.getState().pendingMoveOperations["job-1"]
      ).toEqual(
        expect.objectContaining({
          kind: "move",
          entries: [
            {
              originalPath: "/source/a.txt",
              currentPath: "/target/a.txt",
            },
          ],
        })
      );
    });
  });

  describe("handleCopyMove — 충돌 처리", () => {
    it("충돌이 있으면 conflictFiles를 설정하고 진행을 중단한다", async () => {
      mockCheckCopyConflicts.mockResolvedValue(["existing.txt"]);
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(result.current.conflictFiles).toEqual(["existing.txt"]);
      // progress 다이얼로그를 열지 않음
      expect(mockSetOpenDialog).not.toHaveBeenCalledWith("progress");
    });

    it("pasteMode 복사에서 충돌 시 keepBoth=true로 즉시 실행한다", async () => {
      mockCheckCopyConflicts.mockResolvedValue(["existing.txt"]);
      props.isPasteMode = true;
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockSubmitJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "copy", keepBoth: true })
      );
    });
  });

  describe("handleCopyMove — cut 클립보드 처리", () => {
    it("pasteMode에서 cut 클립보드가 있으면 복사 후 클립보드를 지운다", async () => {
      props.isPasteMode = true;
      props.clipboard = {
        operation: "cut" as const,
        paths: ["/source/a.txt"],
        sourcePanel: "left" as const,
      };
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockClearClipboard).toHaveBeenCalled();
    });

    it("pasteMode에서 copy 클립보드는 클립보드를 지우지 않는다", async () => {
      props.isPasteMode = true;
      props.clipboard = {
        operation: "copy" as const,
        paths: ["/source/a.txt"],
        sourcePanel: "left" as const,
      };
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(mockClearClipboard).not.toHaveBeenCalled();
    });
  });

  describe("handleOverwriteAll", () => {
    it("conflictAction이 없으면 operationError를 설정한다", async () => {
      mockResolveConflictAction.mockReturnValue(null);
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleOverwriteAll();
      });
      expect(result.current.operationError).toBeTruthy();
      expect(mockSubmitJob).not.toHaveBeenCalled();
    });

    it("conflictAction이 있으면 overwrite=true로 job을 제출한다", async () => {
      mockResolveConflictAction.mockReturnValue({
        isMove: false,
        sourcePaths: ["/source/a.txt"],
        targetPath: "/target",
      });
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleOverwriteAll();
      });
      expect(mockSubmitJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "copy", overwrite: true })
      );
    });

    it("이동 conflictAction이 있으면 move job에도 overwrite=true를 전달한다", async () => {
      mockResolveConflictAction.mockReturnValue({
        isMove: true,
        sourcePaths: ["/source/a.txt"],
        targetPath: "/target",
      });
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleOverwriteAll();
      });
      expect(mockSubmitJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "move", overwrite: true })
      );
    });
  });

  describe("handleSkipExisting", () => {
    it("conflictAction이 없으면 operationError를 설정한다", async () => {
      mockResolveConflictAction.mockReturnValue(null);
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleSkipExisting();
      });
      expect(result.current.operationError).toBeTruthy();
    });

    it("비충돌 파일이 있으면 해당 파일만 복사한다", async () => {
      mockResolveConflictAction.mockReturnValue({
        isMove: false,
        sourcePaths: ["/source/a.txt", "/source/b.txt"],
        targetPath: "/target",
      });
      mockFilterNonConflictingSourcePaths.mockReturnValue(["/source/b.txt"]);
      mockCheckCopyConflicts.mockResolvedValue(["a.txt"]);
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      await act(async () => {
        await result.current.handleSkipExisting();
      });
      // 충돌 목록으로 걸러야 하고, 건너뛰기는 덮어쓰기·둘 다 남기기를 켜지 않는다
      expect(mockFilterNonConflictingSourcePaths).toHaveBeenCalledWith(
        ["/source/a.txt", "/source/b.txt"],
        ["a.txt"]
      );
      expect(mockSubmitJob).toHaveBeenCalledTimes(1);
      const job = mockSubmitJob.mock.calls[0][0];
      expect(job.sourcePaths).toEqual(["/source/b.txt"]);
      expect(job.overwrite ?? false).toBe(false);
      expect(job.keepBoth ?? false).toBe(false);
    });

    it("비충돌 파일이 없으면 closeDialog를 호출한다", async () => {
      mockResolveConflictAction.mockReturnValue({
        isMove: false,
        sourcePaths: ["/source/a.txt"],
        targetPath: "/target",
      });
      mockFilterNonConflictingSourcePaths.mockReturnValue([]);
      const { result } = renderHook(() => useCopyMoveFlow(props));
      await act(async () => {
        await result.current.handleSkipExisting();
      });
      expect(mockSubmitJob).not.toHaveBeenCalled();
      expect(mockCloseDialog).toHaveBeenCalled();
    });
  });

  describe("openDialog 변경 시 상태 초기화", () => {
    it("openDialog가 변경되면 operationError와 conflictFiles가 초기화된다", async () => {
      mockCheckCopyConflicts.mockResolvedValue(["existing.txt"]);
      const { result, rerender } = renderHook(
        (p: ReturnType<typeof defaultProps>) => useCopyMoveFlow(p),
        { initialProps: props }
      );
      await act(async () => {
        await result.current.handleCopyMove(false);
      });
      expect(result.current.conflictFiles).toHaveLength(1);

      // openDialog 변경으로 상태 초기화
      act(() => {
        rerender({ ...props, openDialog: "mkdir" });
      });
      expect(result.current.conflictFiles).toHaveLength(0);
    });
  });
});

describe("useCopyMoveFlow — 공간 부족 경고", () => {
  const mockCheckTransferSpace = vi.fn();
  let props: ReturnType<typeof defaultProps>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const { useTransferSpaceWarningStore } = await import(
      "../../store/transferSpaceWarningStore"
    );
    useTransferSpaceWarningStore.setState({ pending: null });
    mockResolveTargetPath.mockReturnValue("/target");
    mockCheckCopyConflicts.mockResolvedValue([]);
    mockSubmitJob.mockResolvedValue(undefined);
    mockCheckTransferSpace.mockResolvedValue({
      requiredBytes: 5_000,
      availableBytes: 1_000,
      complete: true,
      insufficient: true,
    });
    props = defaultProps();
    props.fs = {
      ...props.fs,
      checkTransferSpace: mockCheckTransferSpace,
    } as typeof props.fs;
  });

  const answerWarning = async (proceed: boolean) => {
    const { useTransferSpaceWarningStore } = await import(
      "../../store/transferSpaceWarningStore"
    );
    await vi.waitFor(() => {
      expect(useTransferSpaceWarningStore.getState().pending).not.toBeNull();
    });
    expect(useTransferSpaceWarningStore.getState().pending?.shortage).toEqual({
      isMove: false,
      requiredBytes: 5_000,
      availableBytes: 1_000,
      complete: true,
    });
    act(() => {
      useTransferSpaceWarningStore.getState().respond(proceed);
    });
  };

  it("부족하다는 경고에서 취소하면 job을 제출하지 않고 다이얼로그에 남는다", async () => {
    const { result } = renderHook(() => useCopyMoveFlow(props));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.handleCopyMove(false);
    });
    await answerWarning(false);
    await act(async () => {
      await pending;
    });

    expect(mockCheckTransferSpace).toHaveBeenCalledWith(props.selectedPaths, "/target", false);
    expect(mockSubmitJob).not.toHaveBeenCalled();
    expect(mockSetOpenDialog).not.toHaveBeenCalledWith("progress");
    expect(result.current.isSubmitting).toBe(false);
  });

  it("부족하다는 경고에서 계속하면 job을 제출한다", async () => {
    const { result } = renderHook(() => useCopyMoveFlow(props));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.handleCopyMove(false);
    });
    await answerWarning(true);
    await act(async () => {
      await pending;
    });

    expect(mockSetOpenDialog).toHaveBeenCalledWith("progress");
    expect(mockSubmitJob).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "copy", sourcePaths: props.selectedPaths })
    );
  });

  it("공간 확인이 실패하면 경고 없이 진행한다", async () => {
    mockCheckTransferSpace.mockRejectedValue(new Error("statfs failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = renderHook(() => useCopyMoveFlow(props));
    await act(async () => {
      await result.current.handleCopyMove(false);
    });

    expect(mockSubmitJob).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("useCopyMoveFlow — 제출 중 닫기와 폴더 판정", () => {
  const submitted = () => vi.fn().mockResolvedValue({ id: "job-9" });

  beforeEach(() => {
    useDialogStore.setState({ ...useDialogStore.getInitialState(), openDialog: "move" });
    useFileOperationUndoStore.setState(useFileOperationUndoStore.getInitialState());
    mockResolveTargetPath.mockReturnValue("/target/dir");
    mockCheckCopyConflicts.mockResolvedValue([]);
  });

  const makeProps = (fsExtra: object, submitJob = submitted()) => ({
    ...defaultProps(),
    openDialog: "move" as DialogType,
    selectedPaths: ["/source/a.txt"],
    inputValue: "/target/dir",
    fs: { checkCopyConflicts: mockCheckCopyConflicts, submitJob, ...fsExtra } as never,
  });

  it("충돌 확인 중에 닫으면 작업을 제출하지 않는다", async () => {
    mockCheckCopyConflicts.mockImplementation(async () => {
      useDialogStore.getState().closeDialog();
      return [];
    });
    const submitJob = submitted();
    const { result } = renderHook(() => useCopyMoveFlow(makeProps({}, submitJob)));
    await act(() => result.current.handleCopyMove(false));
    expect(submitJob).not.toHaveBeenCalled();
  });

  it("공간 확인 중에 닫으면 작업을 제출하지 않는다", async () => {
    const submitJob = submitted();
    const checkTransferSpace = vi.fn(async () => {
      useDialogStore.getState().closeDialog();
      return { insufficient: false, availableBytes: 1, requiredBytes: 1, complete: true };
    });
    const { result } = renderHook(() =>
      useCopyMoveFlow(makeProps({ checkTransferSpace }, submitJob))
    );
    await act(() => result.current.handleCopyMove(false));
    expect(submitJob).not.toHaveBeenCalled();
  });

  const undoTargetAfterMove = async (fsExtra: object) => {
    const { result } = renderHook(() => useCopyMoveFlow(makeProps(fsExtra)));
    await act(() => result.current.handleCopyMove(true));
    return useFileOperationUndoStore.getState().pendingMoveOperations["job-9"]
      ?.entries[0].currentPath;
  };

  it("끝에 / 없이 입력한 기존 폴더로의 이동은 폴더 안 이동으로 기록한다", async () => {
    await expect(
      undoTargetAfterMove({
        resolvePath: vi.fn(async (path: string) => path),
        getFileAttributes: vi.fn(async () => ({ isDir: true })),
      })
    ).resolves.toBe("/target/dir/a.txt");
  });

  it("없는 경로로의 이동은 이름 변경으로 기록한다", async () => {
    await expect(
      undoTargetAfterMove({
        resolvePath: vi.fn(async () => {
          throw new Error("does not exist");
        }),
        getFileAttributes: vi.fn(),
      })
    ).resolves.toBe("/target/dir");
  });
});
