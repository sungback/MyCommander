import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useShallow } from "zustand/react/shallow";
import { FileList } from "./FileList";
import { useAppCommands } from "../../hooks/useAppCommands";
import { useClipboardStore } from "../../store/clipboardStore";
import { usePanelStore } from "../../store/panelStore";
import { refreshPanelsForChanges } from "../../store/panelRefresh";
import { getCursorEntry } from "../../store/cursorEntry";
import type { FileEntry } from "../../types/file";

const { fs } = vi.hoisted(() => ({
  fs: {
    listDirectory: vi.fn(),
    estimateDirSize: vi.fn(),
    scanDirSize: vi.fn(),
    cancelDirSizeScan: vi.fn(),
    writeFilesToPasteboard: vi.fn(),
  },
}));

vi.mock("../../hooks/useFileSystem", () => ({
  useFileSystem: () => fs,
  getErrorMessage: (_error: unknown, fallback: string) => fallback,
}));
vi.mock("../../hooks/useGitStatus", () => ({ useGitStatus: () => ({ gitStatus: null }) }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, size: 24, start: index * 24 })),
    scrollToIndex: vi.fn(),
  }),
}));

const dir: FileEntry = { name: "dir", path: "/home/dir", kind: "directory", size: 1 };
const child: FileEntry = { name: "child.txt", path: "/home/dir/child.txt", kind: "file", size: 1 };
const a: FileEntry = { name: "a.txt", path: "/home/a.txt", kind: "file", size: 1 };
const b: FileEntry = { name: "b.txt", path: "/home/b.txt", kind: "file", size: 1 };

const Harness = () => {
  const panel = usePanelStore(useShallow((s) => s.leftPanel));
  return (
    <FileList
      currentPath={panel.currentPath}
      accessPath={panel.currentPath}
      files={panel.files}
      selectedItems={panel.selectedItems}
      cursorIndex={panel.cursorIndex}
      isActivePanel
      panelId="left"
      viewMode="detailed"
      onSelect={vi.fn()}
      onEnter={vi.fn()}
      setCursorIndex={(index) => usePanelStore.getState().setCursor("left", index)}
    />
  );
};

const cursorPath = () => getCursorEntry(usePanelStore.getState().leftPanel)?.path;

const setup = async () => {
  render(<Harness />);
  await act(async () => {
    fireEvent.click(
      document.querySelector('[aria-label="Expand folder preview"]') as HTMLElement
    );
  });
};

describe("커서 대상 — 보이는 행 기준", () => {
  beforeEach(() => {
    usePanelStore.setState(usePanelStore.getInitialState());
    useClipboardStore.setState({ clipboard: null });
    fs.listDirectory.mockResolvedValue([child]);
    usePanelStore.getState().setPath("left", "/home");
    usePanelStore.getState().setFiles("left", [dir, a, b]);
  });

  it("펼친 하위 항목에 커서를 두면 명령 대상도 그 항목이다", async () => {
    await setup();
    act(() => usePanelStore.getState().setCursor("left", 1));

    const { result } = renderHook(() => useAppCommands());
    await act(() => result.current.copyToClipboard());

    expect(useClipboardStore.getState().clipboard?.paths).toEqual([child.path]);
  });

  it("목록을 다시 읽어도 커서가 같은 항목에 남는다", async () => {
    await setup();
    act(() => usePanelStore.getState().setCursor("left", 2));
    expect(cursorPath()).toBe(a.path);

    act(() => usePanelStore.getState().setFiles("left", [dir, a, b]));

    expect(usePanelStore.getState().leftPanel.cursorIndex).toBe(2);
    expect(cursorPath()).toBe(a.path);
  });

  const remove = (path: string) =>
    act(() =>
      refreshPanelsForChanges({
        reason: "delete-completed",
        entryPaths: [path],
        removeDeletedEntries: true,
      })
    );

  it("파일 목록이 없는 상태에서도 위쪽 삭제 뒤 커서 번호를 당긴다", () => {
    act(() => usePanelStore.getState().setCursor("left", 2));

    remove(a.path);

    expect(usePanelStore.getState().leftPanel.cursorIndex).toBe(1);
  });

  it("커서 위 항목이 삭제되어도 커서가 같은 항목을 따라간다", () => {
    render(<Harness />);
    act(() => usePanelStore.getState().setCursor("left", 2));

    remove(a.path);

    expect(usePanelStore.getState().leftPanel.cursorIndex).toBe(1);
    expect(cursorPath()).toBe(b.path);
  });

  it("커서 위 항목이 삭제되어도 펼친 하위 항목에 커서가 남는다", async () => {
    usePanelStore.getState().setFiles("left", [a, dir, b]);
    await setup();
    // 폴더가 먼저 정렬되므로 행은 dir, child, a, b 순서다. 위의 dir 대신 a를 지우면 아래가 밀린다.
    act(() => usePanelStore.getState().setCursor("left", 3));

    remove(a.path);

    expect(cursorPath()).toBe(b.path);
  });

  it("위쪽에 새 폴더가 생겨도 펼친 하위 항목에 커서가 남는다", async () => {
    await setup();
    act(() => usePanelStore.getState().setCursor("left", 1));

    const first: FileEntry = { name: "aaa", path: "/home/aaa", kind: "directory", size: 1 };
    act(() => usePanelStore.getState().setFiles("left", [first, dir, a, b]));

    expect(usePanelStore.getState().leftPanel.cursorIndex).toBe(2);
    expect(cursorPath()).toBe(child.path);
  });

  it("커서 항목이 삭제되면 다음 항목이 대상이 된다", async () => {
    await setup();
    act(() => usePanelStore.getState().setCursor("left", 2));

    act(() =>
      refreshPanelsForChanges({
        reason: "delete-completed",
        entryPaths: [a.path],
        removeDeletedEntries: true,
      })
    );

    expect(cursorPath()).toBe(b.path);
  });
});
