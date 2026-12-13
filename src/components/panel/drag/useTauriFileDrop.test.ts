import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDragStore } from "../../../store/dragStore";
import { useTauriFileDrop } from "./useTauriFileDrop";

const { listeners } = vi.hoisted(() => ({
  listeners: [] as Array<(event: { payload: unknown }) => void>,
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: { payload: unknown }) => void) => {
      listeners.push(handler);
      return () => {};
    },
  }),
}));

const drop = (paths: string[]) =>
  listeners[0]({ payload: { type: "drop", paths, position: { x: 10, y: 10 } } });

describe("useTauriFileDrop", () => {
  const copy = vi.fn(async () => true);
  const panel = document.createElement("div");
  panel.dataset.panelId = "left";

  beforeEach(() => {
    listeners.length = 0;
    copy.mockClear();
    useDragStore.setState({ dragInfo: null });
    document.elementFromPoint = () => panel;
  });

  const mount = async (panelId: "left" | "right") => {
    renderHook(() =>
      useTauriFileDrop({ accessPath: "/target", panelId, handleDraggedCopy: copy })
    );
    await waitFor(() => expect(listeners).toHaveLength(1));
  };

  it("copies files dropped on this panel into its folder", async () => {
    await mount("left");
    drop(["/outside/a.txt"]);
    expect(copy).toHaveBeenCalledWith(["/outside/a.txt"], "/target", "left");
  });

  it("ignores drops on another panel", async () => {
    await mount("right");
    drop(["/outside/a.txt"]);
    expect(copy).not.toHaveBeenCalled();
  });

  it("ignores drops of files being dragged out of the app", async () => {
    await mount("left");
    useDragStore.setState({ dragInfo: { paths: ["/x"] } as never });
    drop(["/x"]);
    expect(copy).not.toHaveBeenCalled();
  });
});
