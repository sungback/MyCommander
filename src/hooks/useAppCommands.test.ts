import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useAppCommands } from "./useAppCommands";
import { usePanelStore } from "../store/panelStore";
import { useClipboardStore } from "../store/clipboardStore";
import { useDialogStore } from "../store/dialogStore";

const mockWriteFilesToPasteboard = vi.fn().mockResolvedValue(undefined);
const { mockRenameFile, mockRefreshPanelsForDirectories, mockShowTransientToast, mockOpenInEditor } =
  vi.hoisted(() => ({
    mockRenameFile: vi.fn(),
    mockRefreshPanelsForDirectories: vi.fn(),
    mockShowTransientToast: vi.fn(),
    mockOpenInEditor: vi.fn(),
  }));

vi.mock("./useFileSystem", () => ({
  useFileSystem: () => ({
    writeFilesToPasteboard: mockWriteFilesToPasteboard,
    renameFile: mockRenameFile,
    openInEditor: mockOpenInEditor,
    quitApp: vi.fn().mockResolvedValue(undefined),
    runShellCommand: vi.fn().mockResolvedValue(undefined),
    syncWatchedDirectories: vi.fn().mockResolvedValue(undefined),
    listJobs: vi.fn().mockResolvedValue([]),
  }),
  getErrorMessage: (_e: unknown, fallback: string) => fallback,
}));

vi.mock("../store/panelRefresh", () => ({
  refreshPanelsForDirectories: mockRefreshPanelsForDirectories,
}));

vi.mock("../store/toastStore", () => ({
  showTransientToast: mockShowTransientToast,
}));

vi.mock("../utils/clipboard", () => ({
  writeClipboardText: vi.fn().mockResolvedValue(undefined),
}));

// ── syncOtherPanelToCurrentPath ───────────────────────────────────────────────

describe("useAppCommands — syncOtherPanelToCurrentPath", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
  });

  it("활성 패널 경로를 반대 패널에 복제한다", () => {
    const { result } = renderHook(() => useAppCommands());

    usePanelStore.getState().setPath("left", "/source");
    usePanelStore.getState().setPath("right", "/target");
    usePanelStore.getState().setActivePanel("left");

    result.current.syncOtherPanelToCurrentPath();

    const state = usePanelStore.getState();
    expect(state.leftPanel.currentPath).toBe("/source");
    expect(state.rightPanel.currentPath).toBe("/source");
  });

  it("명시한 원본 패널 기준으로 반대 패널을 동기화한다", () => {
    const { result } = renderHook(() => useAppCommands());

    usePanelStore.getState().setPath("left", "/left-source");
    usePanelStore.getState().setPath("right", "/right-source");
    usePanelStore.getState().setActivePanel("right");

    result.current.syncOtherPanelToCurrentPath("left");

    const state = usePanelStore.getState();
    expect(state.leftPanel.currentPath).toBe("/left-source");
    expect(state.rightPanel.currentPath).toBe("/left-source");
  });

  it("이미 같은 경로면 패널 상태를 다시 만들지 않는다", () => {
    const { result } = renderHook(() => useAppCommands());

    usePanelStore.getState().setPath("left", "/shared");
    usePanelStore.getState().setPath("right", "/shared");

    const beforeRightPanel = usePanelStore.getState().rightPanel;

    result.current.syncOtherPanelToCurrentPath("left");

    expect(usePanelStore.getState().rightPanel).toBe(beforeRightPanel);
  });

  it("resolvedPath가 같으면 다시 동기화하지 않는다", () => {
    const { result } = renderHook(() => useAppCommands());

    usePanelStore.getState().setPath("left", "/Users/back/Dropbox");
    usePanelStore
      .getState()
      .setResolvedPath("left", "/Users/back/Library/CloudStorage/Dropbox");
    usePanelStore.getState().setPath("right", "/Users/back/Library/CloudStorage/Dropbox");

    const beforeRightPanel = usePanelStore.getState().rightPanel;

    result.current.syncOtherPanelToCurrentPath("left");

    expect(usePanelStore.getState().rightPanel).toBe(beforeRightPanel);
  });
});

// ── swapPanels ────────────────────────────────────────────────────────────────

describe("useAppCommands — swapPanels", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
  });

  it("좌/우 패널 경로를 서로 교환한다", () => {
    usePanelStore.getState().setPath("left", "/left-path");
    usePanelStore.getState().setPath("right", "/right-path");

    const { result } = renderHook(() => useAppCommands());
    result.current.swapPanels();

    const state = usePanelStore.getState();
    expect(state.leftPanel.currentPath).toBe("/right-path");
    expect(state.rightPanel.currentPath).toBe("/left-path");
  });
});

// ── copyCurrentPath ───────────────────────────────────────────────────────────

describe("useAppCommands — copyCurrentPath", () => {
  beforeEach(async () => {
    usePanelStore.setState(usePanelStore.getInitialState());
    vi.clearAllMocks();
    const { writeClipboardText } = await import("../utils/clipboard");
    vi.mocked(writeClipboardText).mockResolvedValue(undefined);
  });

  it("활성 패널의 currentPath를 클립보드에 복사한다", async () => {
    usePanelStore.getState().setPath("left", "/home/user");
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    await result.current.copyCurrentPath();

    const { writeClipboardText } = await import("../utils/clipboard");
    expect(vi.mocked(writeClipboardText)).toHaveBeenCalledWith("/home/user");
  });

  it("패널 id를 명시하면 해당 패널 경로를 복사한다", async () => {
    usePanelStore.getState().setPath("right", "/right-path");
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    await result.current.copyCurrentPath("right");

    const { writeClipboardText } = await import("../utils/clipboard");
    expect(vi.mocked(writeClipboardText)).toHaveBeenCalledWith("/right-path");
  });
});

// ── copyToClipboard / cutToClipboard ─────────────────────────────────────────

describe("useAppCommands — copyToClipboard / cutToClipboard", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useClipboardStore.setState({ clipboard: null });
    mockWriteFilesToPasteboard.mockClear();
  });

  it("copyToClipboard: 선택 항목을 copy 클립보드에 저장한다", async () => {
    usePanelStore.getState().setPath("left", "/home");
    usePanelStore.setState((s) => ({
      ...s,
      leftPanel: {
        ...s.leftPanel,
        files: [
          { name: "..", path: "/", kind: "directory" },
          { name: "a.txt", path: "/home/a.txt", kind: "file" },
        ],
        selectedItems: new Set(["/home/a.txt"]),
      },
      activePanel: "left",
    }));

    const { result } = renderHook(() => useAppCommands());
    await result.current.copyToClipboard();

    const clip = useClipboardStore.getState().clipboard;
    expect(clip?.operation).toBe("copy");
    expect(clip?.paths).toEqual(["/home/a.txt"]);
  });

  it("cutToClipboard: 선택 항목을 cut 클립보드에 저장한다", async () => {
    usePanelStore.setState((s) => ({
      ...s,
      leftPanel: {
        ...s.leftPanel,
        files: [
          { name: "..", path: "/", kind: "directory" },
          { name: "b.txt", path: "/home/b.txt", kind: "file" },
        ],
        selectedItems: new Set(["/home/b.txt"]),
      },
      activePanel: "left",
    }));

    const { result } = renderHook(() => useAppCommands());
    await result.current.cutToClipboard();

    const clip = useClipboardStore.getState().clipboard;
    expect(clip?.operation).toBe("cut");
    expect(clip?.paths).toEqual(["/home/b.txt"]);
  });
});

describe("useAppCommands — 시스템 클립보드 쓰기 실패", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useClipboardStore.setState({ clipboard: null });
    mockShowTransientToast.mockClear();
  });

  it.each(["copyToClipboard", "cutToClipboard"] as const)(
    "%s: 성공으로만 알리지 않고 오류 토스트를 띄운다",
    async (command) => {
      mockWriteFilesToPasteboard.mockRejectedValueOnce(new Error("denied"));
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      usePanelStore.setState((s) => ({
        ...s,
        leftPanel: { ...s.leftPanel, selectedItems: new Set(["/home/a.txt"]) },
        activePanel: "left",
      }));

      const { result } = renderHook(() => useAppCommands());
      await result.current[command]();

      // 앱 안 붙여넣기는 계속 쓸 수 있어야 한다.
      expect(useClipboardStore.getState().clipboard?.paths).toEqual(["/home/a.txt"]);
      expect(mockShowTransientToast).toHaveBeenCalledTimes(1);
      expect(mockShowTransientToast).toHaveBeenCalledWith(
        expect.stringContaining("시스템 클립보드에는 쓰지 못했습니다"),
        expect.objectContaining({ tone: "error" })
      );
      consoleSpy.mockRestore();
    }
  );
});

// ── pasteFromClipboard ────────────────────────────────────────────────────────

describe("useAppCommands — pasteFromClipboard", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useClipboardStore.setState({ clipboard: null });
    useDialogStore.setState(useDialogStore.getInitialState());
  });

  it("clipboard가 없으면 아무것도 하지 않는다", () => {
    const { result } = renderHook(() => useAppCommands());
    result.current.pasteFromClipboard();
    expect(useDialogStore.getState().openDialog).toBeNull();
  });

  it("copy 클립보드이면 copy 다이얼로그를 연다", () => {
    useClipboardStore.setState({
      clipboard: { paths: ["/src/a.txt"], operation: "copy", sourcePanel: "left" },
    });
    usePanelStore.getState().setPath("right", "/dst");
    usePanelStore.getState().setActivePanel("right");

    const { result } = renderHook(() => useAppCommands());
    result.current.pasteFromClipboard();

    expect(useDialogStore.getState().openDialog).toBe("copy");
    expect(useDialogStore.getState().isPasteMode).toBe(true);
  });

  it("cut 클립보드이면 move 다이얼로그를 연다", () => {
    useClipboardStore.setState({
      clipboard: { paths: ["/src/a.txt"], operation: "cut", sourcePanel: "left" },
    });
    usePanelStore.getState().setPath("right", "/dst");
    usePanelStore.getState().setActivePanel("right");

    const { result } = renderHook(() => useAppCommands());
    result.current.pasteFromClipboard();

    expect(useDialogStore.getState().openDialog).toBe("move");
    expect(useDialogStore.getState().isPasteMode).toBe(true);
  });

  it("cut이고 원본과 같은 폴더면 다이얼로그를 열지 않는다", () => {
    useClipboardStore.setState({
      clipboard: {
        paths: ["/same/a.txt"],
        operation: "cut",
        sourcePanel: "left",
      },
    });
    usePanelStore.getState().setPath("left", "/same");
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current.pasteFromClipboard();

    expect(useDialogStore.getState().openDialog).toBeNull();
  });
});

// ── normalizeSelectionToNfc ───────────────────────────────────────────────────

describe("useAppCommands — normalizeSelectionToNfc", () => {
  const nfd = (text: string) => text.normalize("NFD");

  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    mockRenameFile.mockReset();
    mockRenameFile.mockResolvedValue(undefined);
    mockRefreshPanelsForDirectories.mockClear();
    mockShowTransientToast.mockClear();
  });

  it("선택한 항목 전체를 NFC로 바꾸고 폴더를 갱신한다", async () => {
    const first = `/work/${nfd("가나.txt")}`;
    const second = `/work/${nfd("다라.txt")}`;
    usePanelStore.getState().setSelection("left", [first, second, "/work/plain.txt"]);
    const { result } = renderHook(() => useAppCommands());

    await result.current.normalizeSelectionToNfc();

    expect(mockRenameFile).toHaveBeenCalledTimes(2);
    expect(mockRenameFile).toHaveBeenCalledWith(first, "/work/가나.txt");
    expect(mockRenameFile).toHaveBeenCalledWith(second, "/work/다라.txt");
    expect(mockRefreshPanelsForDirectories).toHaveBeenCalledWith(["/work"]);
    expect(mockShowTransientToast).toHaveBeenCalledWith("2개 파일명을 NFC로 변환했습니다.", {
      tone: "info",
    });
  });

  it("선택이 없으면 커서 항목을 바꾼다", async () => {
    const entryPath = `/work/${nfd("머신.txt")}`;
    usePanelStore.getState().setFiles("left", [
      { name: nfd("머신.txt"), path: entryPath, kind: "file" },
    ]);
    usePanelStore.getState().setCursor("left", 0);
    const { result } = renderHook(() => useAppCommands());

    await result.current.normalizeSelectionToNfc();

    expect(mockRenameFile).toHaveBeenCalledWith(entryPath, "/work/머신.txt");
  });

  it("대상이 없으면 이름을 바꾸지 않고 알린다", async () => {
    const { result } = renderHook(() => useAppCommands());

    await result.current.normalizeSelectionToNfc();

    expect(mockRenameFile).not.toHaveBeenCalled();
    expect(mockShowTransientToast).toHaveBeenCalledWith("변환할 항목이 없습니다", {
      durationMs: 1400,
    });
  });
});

// ── openPreview ───────────────────────────────────────────────────────────────

describe("useAppCommands — openCopy / openMove / openDelete 빈 대상", () => {
  const commandsToCheck = [
    ["openCopy", "copy"],
    ["openMove", "move"],
    ["openDelete", "delete"],
    ["openPermanentDelete", "permanentDelete"],
  ] as const;

  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useDialogStore.getState().closeDialog();
    mockShowTransientToast.mockClear();
  });

  it.each(commandsToCheck)("%s: 대상이 없으면 대화상자를 열지 않고 안내한다", (command) => {
    usePanelStore.getState().setFiles("left", [{ name: "..", path: "/", kind: "directory" }]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current[command]();

    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "선택된 항목이 없습니다",
      expect.anything()
    );
  });

  it.each(commandsToCheck)("%s: 커서 파일이 있으면 대화상자를 연다", (command, dialog) => {
    usePanelStore.getState().setFiles("left", [
      { name: "a.txt", path: "/d/a.txt", kind: "file", size: 1 },
    ]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current[command]();

    expect(useDialogStore.getState().openDialog).toBe(dialog);
  });
});

describe("useAppCommands — openRename", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useDialogStore.getState().closeDialog();
    mockShowTransientToast.mockClear();
  });

  const files = [
    { name: "..", path: "/", kind: "directory" as const },
    { name: "a.txt", path: "/d/a.txt", kind: "file" as const, size: 1 },
    { name: "sub", path: "/d/sub", kind: "directory" as const },
  ];
  // setFiles가 폴더를 앞으로 정렬하므로 커서는 이름으로 찾는다.
  const setup = (selected: string[], cursorName: string) => {
    usePanelStore.getState().setFiles("left", files);
    usePanelStore.getState().setSelection("left", selected);
    const cursorIndex = usePanelStore
      .getState()
      .leftPanel.files.findIndex((entry) => entry.name === cursorName);
    usePanelStore.getState().setCursor("left", cursorIndex);
    usePanelStore.getState().setActivePanel("left");
  };

  it("커서 항목의 이름 바꾸기 대화상자를 연다", () => {
    setup([], "a.txt");
    const { result } = renderHook(() => useAppCommands());
    result.current.openRename();
    const dialog = useDialogStore.getState();
    expect(dialog.openDialog).toBe("rename");
    // setFiles가 항목에 필드를 더할 수 있어 핵심 필드만 비교한다.
    expect(dialog.dialogTarget).toMatchObject({
      panelId: "left",
      path: "/d/a.txt",
      entry: { name: "a.txt", path: "/d/a.txt", kind: "file" },
    });
  });

  it("선택 항목이 하나면 커서가 아니라 선택 항목을 대상으로 한다", () => {
    setup(["/d/sub"], "a.txt");
    const { result } = renderHook(() => useAppCommands());
    result.current.openRename();
    expect(useDialogStore.getState().dialogTarget?.path).toBe("/d/sub");
  });

  it("폴더도 이름을 바꿀 수 있다", () => {
    setup([], "sub");
    const { result } = renderHook(() => useAppCommands());
    result.current.openRename();
    expect(useDialogStore.getState().openDialog).toBe("rename");
  });

  it("여러 항목을 선택했으면 열지 않고 일괄 이름 변경을 안내한다", () => {
    setup(["/d/a.txt", "/d/sub"], "a.txt");
    const { result } = renderHook(() => useAppCommands());
    result.current.openRename();
    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "여러 항목은 일괄 이름 변경 도구로 바꿀 수 있습니다",
      expect.anything()
    );
  });

  it("커서가 ..이고 선택이 없으면 열지 않고 안내한다", () => {
    setup([], "..");
    const { result } = renderHook(() => useAppCommands());
    result.current.openRename();
    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "선택된 항목이 없습니다",
      expect.anything()
    );
  });
});

describe("useAppCommands — openEditor", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    mockOpenInEditor.mockReset().mockResolvedValue(undefined);
    mockShowTransientToast.mockClear();
  });

  it("커서 파일을 편집기로 연다", async () => {
    usePanelStore.getState().setFiles("left", [
      { name: "a.txt", path: "/d/a.txt", kind: "file", size: 1 },
    ]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    await result.current.openEditor();

    expect(mockOpenInEditor).toHaveBeenCalledWith("/d/a.txt");
  });

  it("대상이 없으면 편집기를 열지 않고 안내 토스트를 띄운다", async () => {
    usePanelStore.getState().setFiles("left", [{ name: "..", path: "/", kind: "directory" }]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    await result.current.openEditor();

    expect(mockOpenInEditor).not.toHaveBeenCalled();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "선택된 항목이 없습니다",
      expect.anything()
    );
  });

  it("폴더면 편집기를 열지 않고 안내 토스트를 띄운다", async () => {
    usePanelStore.getState().setFiles("left", [
      { name: "Downloads", path: "/d/Downloads", kind: "directory" },
    ]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    await result.current.openEditor();

    expect(mockOpenInEditor).not.toHaveBeenCalled();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "폴더는 편집할 수 없습니다",
      expect.anything()
    );
  });
});

describe("useAppCommands — openPreview", () => {
  const file = (name: string) => ({ name, path: `/d/${name}`, kind: "file" as const, size: 1 });

  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useDialogStore.getState().closeDialog();
  });

  it("커서 파일을 대상으로 미리보기 대화상자를 연다", () => {
    usePanelStore.getState().setFiles("left", [file("a.txt"), file("b.txt")]);
    usePanelStore.getState().setCursor("left", 1);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current.openPreview();

    const dialog = useDialogStore.getState();
    expect(dialog.openDialog).toBe("preview");
    expect(dialog.dialogTarget).toEqual({ panelId: "left", path: "/d/b.txt" });
  });

  it("선택 항목이 있으면 선택 항목을 대상으로 한다", () => {
    usePanelStore.getState().setFiles("right", [file("a.txt"), file("b.txt")]);
    usePanelStore.getState().setSelection("right", ["/d/a.txt"]);
    usePanelStore.getState().setCursor("right", 1);
    usePanelStore.getState().setActivePanel("right");

    const { result } = renderHook(() => useAppCommands());
    result.current.openPreview();

    expect(useDialogStore.getState().dialogTarget).toEqual({
      panelId: "right",
      path: "/d/a.txt",
    });
  });

  it("폴더면 대화상자를 열지 않고 안내 토스트를 띄운다", () => {
    mockShowTransientToast.mockClear();
    usePanelStore.getState().setFiles("left", [
      { name: "Downloads", path: "/d/Downloads", kind: "directory" },
    ]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current.openPreview();

    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "폴더는 미리보기를 지원하지 않습니다",
      expect.anything()
    );
  });

  it("선택 항목이 폴더여도 대화상자를 열지 않는다", () => {
    usePanelStore.getState().setFiles("right", [
      { name: "Downloads", path: "/d/Downloads", kind: "directory" },
    ]);
    usePanelStore.getState().setSelection("right", ["/d/Downloads"]);
    usePanelStore.getState().setActivePanel("right");

    const { result } = renderHook(() => useAppCommands());
    result.current.openPreview();

    expect(useDialogStore.getState().openDialog).toBeNull();
  });

  describe("펼친 하위 폴더 선택", () => {
    const addEntryElement = (path: string, kind: string) => {
      const element = document.createElement("div");
      element.dataset.entryPath = path;
      element.dataset.entryName = path.split("/").pop() ?? "";
      element.dataset.entryKind = kind;
      document.body.appendChild(element);
      return element;
    };

    afterEach(() => {
      document.body.replaceChildren();
    });

    it("화면의 펼친 폴더를 선택하면 대화상자를 열지 않는다", () => {
      usePanelStore.getState().setFiles("left", [file("a.txt")]);
      usePanelStore.getState().setSelection("left", ["/d/parent/child"]);
      usePanelStore.getState().setActivePanel("left");
      addEntryElement("/d/parent/child", "directory");

      const { result } = renderHook(() => useAppCommands());
      result.current.openPreview();

      expect(useDialogStore.getState().openDialog).toBeNull();
    });

    it("화면의 펼친 파일을 선택하면 미리보기를 연다", () => {
      usePanelStore.getState().setFiles("left", [file("a.txt")]);
      usePanelStore.getState().setSelection("left", ["/d/parent/note.txt"]);
      usePanelStore.getState().setActivePanel("left");
      addEntryElement("/d/parent/note.txt", "file");

      const { result } = renderHook(() => useAppCommands());
      result.current.openPreview();

      expect(useDialogStore.getState().dialogTarget?.path).toBe("/d/parent/note.txt");
    });
  });

  it("대상이 없으면 대화상자를 열지 않는다", () => {
    usePanelStore.getState().setFiles("left", [{ name: "..", path: "/", kind: "directory" }]);
    usePanelStore.getState().setCursor("left", 0);
    usePanelStore.getState().setActivePanel("left");

    const { result } = renderHook(() => useAppCommands());
    result.current.openPreview();

    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(mockShowTransientToast).toHaveBeenCalledWith(
      "선택된 항목이 없습니다",
      expect.anything()
    );
  });
});
