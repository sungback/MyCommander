import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDialogStore } from "../../../store/dialogStore";
import { usePanelStore } from "../../../store/panelStore";
import { useToastStore } from "../../../store/toastStore";
import { useZipExtraction } from "./useZipExtraction";

const { extractZipEntries } = vi.hoisted(() => ({ extractZipEntries: vi.fn() }));

vi.mock("../../../hooks/useFileSystem", () => ({
  useFileSystem: () => ({ extractZipEntries }),
}));

const entries = [{ index: 0, path: "a.txt" }];

describe("useZipExtraction", () => {
  beforeEach(() => {
    extractZipEntries.mockReset();
    useDialogStore.setState(useDialogStore.getInitialState());
    useToastStore.setState(useToastStore.getInitialState());
    usePanelStore.setState((state) => ({
      rightPanel: {
        ...state.rightPanel,
        currentPath: "/shown",
        resolvedPath: "/real",
      },
    }));
    useDialogStore.getState().openPreviewDialog({ panelId: "left", path: "/src/a.zip" });
  });

  it("반대 패널의 접근 경로에 풀고 미리보기를 닫는다", async () => {
    extractZipEntries.mockResolvedValue("/real/a");
    const { result } = renderHook(() => useZipExtraction("/src/a.zip"));

    await result.current(entries);

    expect(extractZipEntries).toHaveBeenCalledWith("/src/a.zip", "/real", entries);
    expect(useDialogStore.getState().openDialog).toBeNull();
    expect(useToastStore.getState().toasts[0]?.tone).toBe("success");
  });

  it("실패하면 원인을 알리고 미리보기를 유지한다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    extractZipEntries.mockRejectedValue("disk full");
    const { result } = renderHook(() => useZipExtraction("/src/a.zip"));

    await result.current(entries);

    expect(useDialogStore.getState().openDialog).toBe("preview");
    expect(useToastStore.getState().toasts[0]?.message).toContain("disk full");
  });
});
