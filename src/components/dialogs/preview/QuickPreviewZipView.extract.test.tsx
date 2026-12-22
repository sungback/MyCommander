import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ZipArchivePreview, ZipEntryPreview } from "../../../types/zipPreview";
import { QuickPreviewZipView } from "./QuickPreviewZipView";

const entry = (path: string, isDir = false): ZipEntryPreview => ({
  path,
  name: path,
  isDir,
  size: isDir ? 0 : 10,
  compressedSize: isDir ? 0 : 5,
});

const archiveOf = (entries: ZipEntryPreview[]): ZipArchivePreview => ({
  fileName: "a.zip",
  fileSize: 100,
  totalEntries: entries.length,
  totalFiles: entries.filter((e) => !e.isDir).length,
  totalDirs: entries.filter((e) => e.isDir).length,
  totalUncompressedSize: 20,
  totalCompressedSize: 10,
  entries,
});

const renderView = (entries: ZipEntryPreview[]) => {
  const onExtract = vi.fn().mockResolvedValue(undefined);
  render(<QuickPreviewZipView archive={archiveOf(entries)} onExtract={onExtract} />);
  return onExtract;
};

const clickExtract = () =>
  fireEvent.click(screen.getByTitle("선택한 항목을 반대 패널의 새 폴더에 풀기"));

describe("QuickPreviewZipView 선택 해제", () => {
  it("onExtract가 없으면 체크박스를 그리지 않는다", () => {
    render(<QuickPreviewZipView archive={archiveOf([entry("a.txt")])} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("폴더 항목이 없는 ZIP의 폴더를 고르면 하위 파일을 넘긴다", async () => {
    const onExtract = renderView([entry("z.txt"), entry("docs/a.txt"), entry("docs/b.txt")]);

    fireEvent.click(screen.getByLabelText("docs 선택"));
    expect(screen.getByText("반대 패널에 풀기 (파일 2개)")).toBeInTheDocument();
    clickExtract();

    await waitFor(() =>
      expect(onExtract).toHaveBeenCalledWith([
        { index: 1, path: "docs/a.txt" },
        { index: 2, path: "docs/b.txt" },
      ])
    );
  });

  it("역슬래시 ZIP의 폴더를 고르면 원래 이름의 하위 파일을 넘긴다", async () => {
    const onExtract = renderView([entry("docs\\", true), entry("docs\\a.txt")]);

    fireEvent.click(screen.getByLabelText("docs 선택"));
    clickExtract();

    await waitFor(() =>
      expect(onExtract).toHaveBeenCalledWith([
        { index: 0, path: "docs\\" },
        { index: 1, path: "docs\\a.txt" },
      ])
    );
  });

  it("정렬한 표에서도 ZIP 안의 순번을 넘기고 폴더 행은 하위를 포함한다", async () => {
    const onExtract = renderView([entry("z.txt"), entry("docs/", true), entry("docs/a.txt")]);
    fireEvent.click(screen.getByTitle("목록 형식으로 보기"));

    fireEvent.click(screen.getByLabelText("docs/ 선택"));
    clickExtract();

    await waitFor(() =>
      expect(onExtract).toHaveBeenCalledWith([
        { index: 1, path: "docs/" },
        { index: 2, path: "docs/a.txt" },
      ])
    );
  });
});
