// 미리보기 로더. 확장자별 렌더러를 동적 import로 지연 로딩하고, 파일 읽기 구현을 핸들러 컨텍스트로 묶어 넘긴다.
import { convertFileSrc } from "@tauri-apps/api/core";
import { useFileSystem } from "../../../hooks/useFileSystem";
import {
  type CsvRendererModule,
  type MarkdownRendererModule,
  type NotebookRendererModule,
  type HwpxRendererModule,
  type SqliteRendererModule,
  type TextHighlighterModule,
  type XlsxRendererModule,
  type ZipRendererModule,
} from "./quickPreviewRenderers/shared";
import { getExtension } from "./quickPreviewFileTypes";
import { loadPreviewFromHandlers } from "./quickPreviewHandlers";
import type {
  DocxRendererModule,
  PreviewState,
  QuickPreviewLoaderOptions,
  PreviewType,
} from "./quickPreviewTypes";

export { getExtension, getFileName } from "./quickPreviewFileTypes";
export type { PreviewState, PreviewType, QuickPreviewLoaderOptions };

// 렌더러는 필요할 때만 동적 import해 jszip·marked·highlight.js 같은 무거운 의존성이 초기 번들에 들어가지 않게 한다.
const defaultLoadDocxRenderer = async (
  readFileBinary?: (path: string, maxBytes?: number) => Promise<ArrayBuffer | Uint8Array>
): Promise<DocxRendererModule> => {
  const { renderDocx } = await import("./quickPreviewDocxRenderer");

  return {
    renderDocx: (filePath) => renderDocx(filePath, { readFileBinary }),
  };
};

const defaultLoadTextHighlighter = async (): Promise<TextHighlighterModule> => {
  const { defaultLoadTextHighlighter: loadRenderer } = await import(
    "./quickPreviewRenderers/textHighlighter"
  );

  return loadRenderer();
};

const defaultLoadMarkdownRenderer = async (): Promise<MarkdownRendererModule> => {
  const { defaultLoadMarkdownRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/markdownRenderer"
  );

  return loadRenderer();
};

const defaultLoadNotebookRenderer = async (): Promise<NotebookRendererModule> => {
  const { defaultLoadNotebookRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/notebookRenderer"
  );

  return loadRenderer();
};

const defaultLoadHwpxRenderer = async (
  readFileBinary?: (path: string, maxBytes?: number) => Promise<ArrayBuffer | Uint8Array>
): Promise<HwpxRendererModule> => {
  const { defaultLoadHwpxRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/hwpxRenderer"
  );

  return loadRenderer({ readFileBinary });
};

const defaultLoadXlsxRenderer = async (
  readFileBinary?: (path: string, maxBytes?: number) => Promise<ArrayBuffer | Uint8Array>
): Promise<XlsxRendererModule> => {
  const { defaultLoadXlsxRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/xlsxRenderer"
  );

  return loadRenderer({ readFileBinary });
};

const defaultLoadCsvRenderer = async (): Promise<CsvRendererModule> => {
  const { defaultLoadCsvRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/csvRenderer"
  );

  return loadRenderer();
};

const defaultLoadSqliteRenderer = async (): Promise<SqliteRendererModule> => {
  const { defaultLoadSqliteRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/sqliteRenderer"
  );

  return loadRenderer();
};

const defaultLoadZipRenderer = async (
  previewZipArchive?: (filePath: string) => Promise<import("../../../types/zipPreview").ZipArchivePreview>
): Promise<ZipRendererModule> => {
  const { defaultLoadZipRenderer: loadRenderer } = await import(
    "./quickPreviewRenderers/zipRenderer"
  );

  return loadRenderer({ previewZipArchive });
};

/** "소스 보기"에 쓸 하이라이트 HTML을 만든다. 하이라이트에 실패하면 null이라 화면이 원문으로 대체한다. */
export const loadSourceHighlightHtml = async (
  content: string,
  renderExt: string,
  options: Pick<QuickPreviewLoaderOptions, "loadTextHighlighter"> = {}
) => {
  const loadTextHighlighter = options.loadTextHighlighter ?? defaultLoadTextHighlighter;
  const highlighter = await loadTextHighlighter();
  return highlighter.highlightSource(content, renderExt);
};

/** 경로의 확장자에 맞는 PreviewState를 만든다. options로 읽기·렌더러 구현을 바꿀 수 있다. */
export const loadPreviewForPath = async (
  path: string,
  options: QuickPreviewLoaderOptions = {}
): Promise<PreviewState> => {
  const extension = getExtension(path);
  // invokeImpl이 있으면 모든 파일 읽기를 그 함수로 보내고, 없으면 useFileSystem() facade를 쓴다. max_bytes는 지정했을 때만 전달한다.
  const readFileContent = (filePath: string, maxBytes?: number) =>
    options.invokeImpl
      ? options.invokeImpl<string>("read_file_content", {
          path: filePath,
          ...(maxBytes != null ? { max_bytes: maxBytes } : {}),
        })
      : (options.readFileContent ?? useFileSystem().readFileContent)(filePath, maxBytes);
  const readFileBinary = (filePath: string, maxBytes?: number) =>
    options.invokeImpl
      ? options.invokeImpl<ArrayBuffer>("read_file_binary", {
          path: filePath,
          ...(maxBytes != null ? { max_bytes: maxBytes } : {}),
        })
      : (options.readFileBinary ?? useFileSystem().readFileBinary)(filePath, maxBytes);
  const previewZipArchive = (filePath: string) =>
    options.invokeImpl
      ? options.invokeImpl<import("../../../types/zipPreview").ZipArchivePreview>("preview_zip_archive", {
          path: filePath,
        })
      : useFileSystem().previewZipArchive(filePath);
  const convertFileSrcImpl = options.convertFileSrcImpl ?? convertFileSrc;
  const loadTextHighlighter = options.loadTextHighlighter ?? defaultLoadTextHighlighter;
  const loadMarkdownRenderer = options.loadMarkdownRenderer ?? defaultLoadMarkdownRenderer;
  const loadNotebookRenderer = options.loadNotebookRenderer ?? defaultLoadNotebookRenderer;
  const loadHwpxRenderer =
    options.loadHwpxRenderer ?? (() => defaultLoadHwpxRenderer(readFileBinary));
  const loadXlsxRenderer =
    options.loadXlsxRenderer ?? (() => defaultLoadXlsxRenderer(readFileBinary));
  const loadCsvRenderer = options.loadCsvRenderer ?? defaultLoadCsvRenderer;
  const loadSqliteRenderer = options.loadSqliteRenderer ?? defaultLoadSqliteRenderer;
  const loadDocxRenderer =
    options.loadDocxRenderer ?? (() => defaultLoadDocxRenderer(readFileBinary));
  const loadZipRenderer =
    options.loadZipRenderer ?? (() => defaultLoadZipRenderer(previewZipArchive));

  return loadPreviewFromHandlers(path, {
    extension,
    readFileContent,
    readFileBinary,
    convertFileSrcImpl,
    loadTextHighlighter,
    loadMarkdownRenderer,
    loadNotebookRenderer,
    loadHwpxRenderer,
    loadXlsxRenderer,
    loadCsvRenderer,
    loadSqliteRenderer,
    loadDocxRenderer,
    loadZipRenderer,
  });
};
