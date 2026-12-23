import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDialogStore } from "../../../store/dialogStore";
import { QuickPreviewDialog } from "./QuickPreviewDialog";

const { mockLoadPreviewForPath, mockLoadSourceHighlightHtml, mockReadFileBinary } =
  vi.hoisted(() => ({
    mockLoadPreviewForPath: vi.fn(),
    mockLoadSourceHighlightHtml: vi.fn(),
    mockReadFileBinary: vi.fn(),
  }));

vi.mock("./quickPreviewLoader", () => ({
  getFileName: (path: string) => path.split(/[\\/]/).pop() ?? path,
  loadPreviewForPath: mockLoadPreviewForPath,
  loadSourceHighlightHtml: mockLoadSourceHighlightHtml,
}));

vi.mock("../../../hooks/useFileSystem", () => ({
  useFileSystem: () => ({
    readFileBinary: mockReadFileBinary,
  }),
}));

describe("QuickPreviewDialog status messages", () => {
  beforeEach(() => {
    mockLoadPreviewForPath.mockReset();
    mockLoadSourceHighlightHtml.mockReset();
    mockReadFileBinary.mockReset();
    if (!window.URL.createObjectURL) {
      window.URL.createObjectURL = vi.fn();
    }
    if (!window.URL.revokeObjectURL) {
      window.URL.revokeObjectURL = vi.fn();
    }
    vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:mock-image-url");
    vi.spyOn(window.URL, "revokeObjectURL").mockReturnValue(undefined);

    useDialogStore.setState(useDialogStore.getInitialState());
    useDialogStore.getState().openPreviewDialog({
      panelId: "left",
      path: "/tmp/archive.bin",
    });
  });

  it("shows a consistent unsupported-file message", async () => {
    mockLoadPreviewForPath.mockResolvedValue({ type: "unsupported" });

    render(<QuickPreviewDialog />);

    expect(
      await screen.findByText("미리보기를 지원하지 않는 형식입니다")
    ).toBeInTheDocument();
    expect(
      screen.getByText("이 파일 형식은 빠른 미리보기에서 바로 열 수 없습니다.")
    ).toBeInTheDocument();
  });

  it("shows file-size errors as a size-specific preview status", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockLoadPreviewForPath.mockRejectedValue(
      new Error("파일이 너무 큽니다 (5MB 초과). 미리보기를 지원하지 않습니다.")
    );

    render(<QuickPreviewDialog />);

    expect(await screen.findByText("파일이 너무 큽니다")).toBeInTheDocument();
    expect(
      screen.getByText("5MB를 초과한 파일은 빠른 미리보기에서 열지 않습니다.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("파일이 너무 큽니다 (5MB 초과). 미리보기를 지원하지 않습니다.")
    ).toBeInTheDocument();

    consoleErrorSpy.mockRestore();
  });

  it("keeps rendered preview source toggling available", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "rendered",
      content: "# Title",
      renderedHtml: "<h1>Title</h1>",
      renderExt: "markdown",
    });
    mockLoadSourceHighlightHtml.mockResolvedValue(
      '<span class="hljs-section"># Title</span>'
    );

    render(<QuickPreviewDialog />);

    expect(await screen.findByTitle("소스 보기")).toBeInTheDocument();
    expect(screen.getByTitle("rendered preview")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("소스 보기"));

    expect(await screen.findByTitle("렌더링 보기")).toBeInTheDocument();
    expect(mockLoadSourceHighlightHtml).toHaveBeenCalledWith("# Title", "markdown");
    const sourceText = screen.getByText("# Title");
    expect(sourceText).toBeInTheDocument();
    expect(sourceText.closest("pre")).toHaveClass("select-text");
    expect(sourceText.closest("code")).toHaveClass("select-text");
  });

  it("shows a source-highlight warning and raw source fallback", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockLoadPreviewForPath.mockResolvedValue({
      type: "rendered",
      content: "# Title",
      renderedHtml: "<h1>Title</h1>",
      renderExt: "markdown",
    });
    mockLoadSourceHighlightHtml.mockRejectedValue(new Error("highlighter unavailable"));

    render(<QuickPreviewDialog />);

    fireEvent.click(await screen.findByTitle("소스 보기"));

    expect(
      await screen.findByText(/소스 하이라이트를 적용하지 못해 원문으로 표시합니다/)
    ).toBeInTheDocument();
    expect(screen.getByText("# Title")).toBeInTheDocument();

    consoleErrorSpy.mockRestore();
  });

  it("allows selecting plain text preview contents for copy", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "text",
      content: "copyable text",
    });

    render(<QuickPreviewDialog />);

    expect((await screen.findByText("copyable text")).closest("pre")).toHaveClass(
      "select-text"
    );
  });

  it("allows selecting highlighted text preview contents for copy", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "text",
      content: "const answer = 42;",
      language: "ts",
      highlightedHtml: '<span class="hljs-keyword">const</span> answer = 42;',
    });

    render(<QuickPreviewDialog />);

    const highlightedText = await screen.findByText("const");
    expect(highlightedText.closest("pre")).toHaveClass("select-text");
    expect(highlightedText.closest("code")).toHaveClass("select-text");
  });

  it("renders image preview with initial asset src", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "image",
      src: "asset:///tmp/photo.webp",
    });

    render(<QuickPreviewDialog />);

    const img = (await screen.findByAltText("archive.bin")) as HTMLImageElement;
    expect(img).toBeInTheDocument();
    expect(img.src).toBe("asset:///tmp/photo.webp");
  });

  it("falls back to binary read when image fails to load via asset protocol", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "image",
      src: "asset:///tmp/photo.webp",
    });
    const fakeBuffer = new Uint8Array([82, 73, 70, 70]).buffer;
    mockReadFileBinary.mockResolvedValue(fakeBuffer);

    render(<QuickPreviewDialog />);

    const img = (await screen.findByAltText("archive.bin")) as HTMLImageElement;
    expect(img).toBeInTheDocument();

    // Trigger image error (e.g. 403 Forbidden on asset protocol)
    fireEvent.error(img);

    await waitFor(() => {
      expect(mockReadFileBinary).toHaveBeenCalledWith("/tmp/archive.bin");
      expect(screen.getByAltText<HTMLImageElement>("archive.bin").src).toBe("blob:mock-image-url");
    });
  });

  it("shows error status when both asset protocol and binary fallback fail", async () => {
    mockLoadPreviewForPath.mockResolvedValue({
      type: "image",
      src: "asset:///tmp/photo.webp",
    });
    mockReadFileBinary.mockRejectedValue(new Error("Permission denied"));

    render(<QuickPreviewDialog />);

    const img = (await screen.findByAltText("archive.bin")) as HTMLImageElement;
    fireEvent.error(img);

    expect(await screen.findByText("이미지를 불러오지 못했습니다")).toBeInTheDocument();
    expect(screen.getByText("Permission denied")).toBeInTheDocument();
  });

  it("검색창의 Space는 미리보기를 닫지 않는다", () => {
    mockLoadPreviewForPath.mockResolvedValue({ type: "unsupported" });
    render(<QuickPreviewDialog />);
    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);

    const notPrevented = fireEvent.keyDown(input, { key: " ", code: "Space" });

    expect(notPrevented).toBe(true);
    expect(useDialogStore.getState().openDialog).toBe("preview");
    input.remove();
  });

  it("ZIP 선택 컨트롤의 Space는 미리보기를 닫지 않는다", () => {
    mockLoadPreviewForPath.mockResolvedValue({ type: "unsupported" });
    render(<QuickPreviewDialog />);
    const control = document.createElement("input");
    control.setAttribute("data-zip-select", "");
    document.body.appendChild(control);

    fireEvent.keyDown(control, { key: " ", code: "Space" });
    expect(useDialogStore.getState().openDialog).toBe("preview");

    control.remove();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(useDialogStore.getState().openDialog).toBeNull();
  });
});
