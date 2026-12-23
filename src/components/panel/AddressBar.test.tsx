import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddressBar } from "./AddressBar";
import { useUiStore } from "../../store/uiStore";

const {
  mockSetPath,
  mockGoBack,
  mockGoForward,
  mockRefreshPanel,
  mockSetActivePanel,
  mockGetHomeDir,
  mockSyncOtherPanelToCurrentPath,
  mockCopyCurrentPath,
  mockGetBreadcrumbParts,
  mockIsMacPlatform,
  mockResolvePath,
  mockListDirectory,
} = vi.hoisted(() => ({
  mockResolvePath: vi.fn(),
  mockListDirectory: vi.fn(),
  mockSetPath: vi.fn(),
  mockGoBack: vi.fn(),
  mockGoForward: vi.fn(),
  mockRefreshPanel: vi.fn(),
  mockSetActivePanel: vi.fn(),
  mockGetHomeDir: vi.fn(),
  mockSyncOtherPanelToCurrentPath: vi.fn(),
  mockCopyCurrentPath: vi.fn(),
  mockGetBreadcrumbParts: vi.fn(),
  mockIsMacPlatform: vi.fn(),
}));

const mockPanelState = {
  leftPanel: {
    currentPath: "/home/user/docs",
    resolvedPath: undefined as string | undefined,
    historyIndex: 1,
    history: ["/home/user", "/home/user/docs"],
  },
  rightPanel: {
    currentPath: "/home/user/pictures",
    resolvedPath: undefined as string | undefined,
    historyIndex: 0,
    history: ["/home/user/pictures"],
  },
  setPath: mockSetPath,
  goBack: mockGoBack,
  goForward: mockGoForward,
  refreshPanel: mockRefreshPanel,
  setActivePanel: mockSetActivePanel,
  activePanel: "left" as "left" | "right",
};

vi.mock("../../store/panelStore", () => ({
  usePanelStore: vi.fn().mockImplementation((selector: (s: typeof mockPanelState) => unknown) =>
    selector(mockPanelState)
  ),
}));

vi.mock("../../hooks/useGitStatus", () => ({
  useGitStatus: vi.fn().mockReturnValue({ gitStatus: null }),
}));

vi.mock("../../hooks/useFileSystem", () => ({
  useFileSystem: () => ({
    getHomeDir: mockGetHomeDir,
    resolvePath: mockResolvePath,
    listDirectory: mockListDirectory,
  }),
}));

vi.mock("../../hooks/useAppCommands", () => ({
  isMacPlatform: mockIsMacPlatform,
  useAppCommands: () => ({
    syncOtherPanelToCurrentPath: mockSyncOtherPanelToCurrentPath,
    copyCurrentPath: mockCopyCurrentPath,
  }),
}));

vi.mock("../../utils/path", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/path")>();
  return {
    ...actual,
    getBreadcrumbParts: mockGetBreadcrumbParts,
  };
});

describe("AddressBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetHomeDir.mockResolvedValue("/home/user");
    mockResolvePath.mockImplementation(async (path: string) => path);
    mockListDirectory.mockResolvedValue([]);
    useUiStore.setState({ pathInputPanel: null });
    mockPanelState.leftPanel.historyIndex = 1;
    mockPanelState.leftPanel.history = ["/home/user", "/home/user/docs"];
    mockPanelState.rightPanel.currentPath = "/home/user/pictures";
    mockPanelState.activePanel = "left";
    mockIsMacPlatform.mockReturnValue(false);
    Object.defineProperty(window.navigator, "platform", {
      configurable: true,
      value: "Linux x86_64",
    });
    mockGetBreadcrumbParts.mockReturnValue([
      { path: "/home", label: "home" },
      { path: "/home/user", label: "user" },
      { path: "/home/user/docs", label: "docs" },
    ]);
  });

  it("historyIndex가 0이면 뒤로 버튼이 비활성화된다", () => {
    mockPanelState.leftPanel.historyIndex = 0;
    mockPanelState.leftPanel.history = ["/home/user"];

    render(<AddressBar panelId="left" />);

    const backButton = screen.getByTitle("뒤로 (Alt+←)");
    expect(backButton).toBeDisabled();
  });

  it("historyIndex가 마지막이면 앞으로 버튼이 비활성화된다", () => {
    mockPanelState.leftPanel.historyIndex = 1;
    mockPanelState.leftPanel.history = ["/home/user", "/home/user/docs"];

    render(<AddressBar panelId="left" />);

    const forwardButton = screen.getByTitle("앞으로 (Alt+→)");
    expect(forwardButton).toBeDisabled();
  });

  it("gitStatus가 있으면 브랜치와 변경 지표를 렌더링한다", async () => {
    const { useGitStatus } = await import("../../hooks/useGitStatus");
    vi.mocked(useGitStatus).mockReturnValueOnce({
      gitStatus: {
        branch: "main",
        modified: ["a.ts", "b.ts"],
        added: ["c.ts"],
        deleted: [],
        untracked: ["d.ts"],
      },
      isLoading: false,
    });

    render(<AddressBar panelId="left" />);

    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("●2")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("?1")).toBeInTheDocument();
  });

  it("gitStatus가 null이면 브랜치 정보를 렌더링하지 않는다", () => {
    render(<AddressBar panelId="left" />);

    expect(screen.queryByText("main")).not.toBeInTheDocument();
  });

  it("두 패널 경로가 같으면 동기화 버튼이 비활성화된다", () => {
    mockPanelState.rightPanel.currentPath = "/home/user/docs";

    render(<AddressBar panelId="left" />);

    const syncButton = screen.getByTitle(/already on this folder/i);
    expect(syncButton).toBeDisabled();
  });

  it("브레드크럼 버튼 클릭 시 해당 경로로 setPath를 호출한다", async () => {
    const user = userEvent.setup();
    render(<AddressBar panelId="left" />);

    await user.click(screen.getByText("user"));

    expect(mockSetActivePanel).toHaveBeenCalledWith("left");
    expect(mockSetPath).toHaveBeenCalledWith("left", "/home/user");
  });

  it("입력한 경로가 열리면 Enter로 이동한다", async () => {
    const user = userEvent.setup();
    render(<AddressBar panelId="left" />);

    await user.click(screen.getByTitle(/경로 직접 입력/));
    const input = screen.getByRole("textbox", { name: "경로 입력" });
    await user.clear(input);
    await user.type(input, "~/lab/{Enter}");

    expect(mockSetPath).toHaveBeenCalledWith("left", "/home/user/lab");
    expect(screen.queryByRole("textbox", { name: "경로 입력" })).not.toBeInTheDocument();
  });

  it("열 수 없는 경로는 이동하지 않고 입력을 남긴다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockListDirectory.mockRejectedValue(new Error("not found"));
    const user = userEvent.setup();
    render(<AddressBar panelId="left" />);

    await user.click(screen.getByTitle(/경로 직접 입력/));
    const input = screen.getByRole("textbox", { name: "경로 입력" });
    await user.clear(input);
    await user.type(input, "/nope{Enter}");

    expect(mockSetPath).not.toHaveBeenCalled();
    expect(input).toHaveValue("/nope");
  });

  it("Tab은 하나뿐인 폴더를 완성하고, 여럿이면 차례로 넘긴다", async () => {
    mockListDirectory.mockResolvedValue([
      { name: "Documents", kind: "directory" },
      { name: "lab-1", kind: "directory" },
      { name: "lab-2", kind: "directory" },
      { name: "Done.txt", kind: "file" },
    ]);
    const user = userEvent.setup();
    render(<AddressBar panelId="left" />);

    await user.click(screen.getByTitle(/경로 직접 입력/));
    const input = screen.getByRole("textbox", { name: "경로 입력" });
    await user.clear(input);
    await user.type(input, "~/do");
    await user.tab();
    expect(input).toHaveValue("~/Documents/");

    await user.clear(input);
    await user.type(input, "~/l");
    await user.tab();
    expect(input).toHaveValue("~/lab-");
    await user.tab();
    expect(input).toHaveValue("~/lab-1");
    await user.tab();
    expect(input).toHaveValue("~/lab-2");
    await user.tab({ shift: true });
    expect(input).toHaveValue("~/lab-1");
  });

  it("Escape는 이동 없이 입력창을 닫는다", async () => {
    const user = userEvent.setup();
    render(<AddressBar panelId="left" />);

    await user.click(screen.getByTitle(/경로 직접 입력/));
    await user.keyboard("{Escape}");

    expect(mockSetPath).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "경로 입력" })).not.toBeInTheDocument();
  });

  it("macOS 루트 브레드크럼은 Macintosh HD로 표시한다", () => {
    mockPanelState.leftPanel.currentPath = "/";
    mockPanelState.leftPanel.historyIndex = 0;
    mockPanelState.leftPanel.history = ["/"];
    mockIsMacPlatform.mockReturnValue(true);
    Object.defineProperty(window.navigator, "platform", {
      configurable: true,
      value: "MacIntel",
    });
    mockGetBreadcrumbParts.mockReturnValue([{ path: "/", label: "/" }]);

    render(<AddressBar panelId="left" />);

    expect(
      screen.getByRole("button", { name: "Macintosh HD" })
    ).toBeInTheDocument();
  });
});
