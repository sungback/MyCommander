import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PanelState } from "../../../types/file";
import { useSyncDialogState } from "./useSyncDialogState";

const panel = (path: string) =>
  ({ currentPath: path, resolvedPath: path, files: [] }) as unknown as PanelState;

describe("useSyncDialogState", () => {
  it("ignores a comparison that finishes after the dialog was closed and reopened", async () => {
    let finish: (value: unknown) => void = () => {};
    const compareDirectories = vi.fn(
      () => new Promise((resolve) => (finish = resolve))
    );
    const props = {
      openDialog: "sync" as string | null,
      leftPanel: panel("/a"),
      rightPanel: panel("/b"),
      showHiddenFiles: false,
      fs: { compareDirectories } as never,
      refreshPanel: vi.fn(),
      setPanelSelection: vi.fn(),
      closeDialog: vi.fn(),
    };
    const { result, rerender } = renderHook((args) => useSyncDialogState(args), {
      initialProps: props,
    });

    let analysis: Promise<void> = Promise.resolve();
    act(() => {
      analysis = result.current.handleStartAnalysis();
    });
    rerender({ ...props, openDialog: null });
    rerender({ ...props, leftPanel: panel("/c"), rightPanel: panel("/d") });
    await act(async () => {
      finish({ items: [{ relPath: "from-a.txt" }], skipped: [] });
      await analysis;
    });

    expect(result.current.stage).toBe("paths");
    expect(result.current.syncItems).toEqual([]);
  });
});
