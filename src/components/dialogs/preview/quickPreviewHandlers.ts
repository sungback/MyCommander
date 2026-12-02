// 확장자별 미리보기 핸들러 모음. 배열 순서대로 시도해 처음 PreviewState를 반환한 핸들러가 채택된다.
import {
  ARCHIVE_EXTENSIONS,
  CSV_EXTENSIONS,
  DOCX_EXTENSIONS,
  HWPX_EXTENSIONS,
  IMAGE_EXTENSIONS,
  NOTEBOOK_EXTENSIONS,
  PDF_EXTENSIONS,
  PPTX_EXTENSIONS,
  RENDER_EXTENSIONS,
  SQLITE_EXTENSIONS,
  TEXT_EXTENSIONS,
  VIDEO_EXTENSIONS,
  XLSX_EXTENSIONS,
} from "./quickPreviewFileTypes";
import { MAX_NOTEBOOK_BYTES } from "./quickPreviewRenderers/shared";
import type {
  DocxRendererModule,
  PreviewState,
  QuickPreviewLoaderOptions,
} from "./quickPreviewTypes";

/** 핸들러가 쓰는 의존성 묶음. 파일 읽기와 렌더러 로더를 주입받아 IPC·동적 import를 직접 알지 못하게 한다. */
export interface QuickPreviewHandlerContext
  extends Required<
    Omit<QuickPreviewLoaderOptions, "invokeImpl" | "convertFileSrcImpl" | "fetchImpl">
  > {
  extension: string;
  convertFileSrcImpl: (path: string) => string;
  readFileContent: (path: string, maxBytes?: number) => Promise<string>;
  loadDocxRenderer: () => Promise<DocxRendererModule>;
}

// 자기 담당이 아니면 null을 반환해 다음 핸들러로 넘긴다.
type QuickPreviewHandler = (
  path: string,
  context: QuickPreviewHandlerContext
) => Promise<PreviewState | null>;

// 이미지·영상·PDF·PPTX는 내용을 읽지 않고 asset URL만 넘겨 화면이 직접 불러오게 한다.
const assetPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (IMAGE_EXTENSIONS.has(context.extension)) {
    return {
      type: "image",
      src: context.convertFileSrcImpl(path),
    };
  }

  if (VIDEO_EXTENSIONS.has(context.extension)) {
    return {
      type: "video",
      src: context.convertFileSrcImpl(path),
    };
  }

  if (PDF_EXTENSIONS.has(context.extension)) {
    return {
      type: "pdf",
      src: context.convertFileSrcImpl(path),
    };
  }

  // 슬라이드 해석과 텍스트 보기는 화면(QuickPreviewPptxView)이 asset URL로 읽어 처리한다.
  if (PPTX_EXTENSIONS.has(context.extension)) {
    return {
      type: "pptx",
      src: context.convertFileSrcImpl(path),
    };
  }

  return null;
};

// HWPX·XLSX·DOCX는 바이너리를 해석해 HTML로 렌더링한다. 원문 소스 보기용 content는 없다.
const officePreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (HWPX_EXTENSIONS.has(context.extension)) {
    const renderer = await context.loadHwpxRenderer();
    return {
      type: "rendered",
      renderedHtml: await renderer.renderHwpx(path),
      renderExt: "hwpx",
    };
  }

  if (XLSX_EXTENSIONS.has(context.extension)) {
    const renderer = await context.loadXlsxRenderer();
    return {
      type: "rendered",
      renderedHtml: await renderer.renderXlsx(path),
      renderExt: context.extension,
    };
  }

  if (DOCX_EXTENSIONS.has(context.extension)) {
    const renderer = await context.loadDocxRenderer();
    return {
      type: "rendered",
      renderedHtml: await renderer.renderDocx(path),
      renderExt: "docx",
    };
  }

  return null;
};

const csvPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!CSV_EXTENSIONS.has(context.extension)) {
    return null;
  }

  const content = await context.readFileContent(path);
  const renderer = await context.loadCsvRenderer();
  return {
    type: "rendered",
    content,
    renderedHtml: await renderer.renderCsv(content, context.extension),
    renderExt: context.extension,
  };
};

const sqlitePreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!SQLITE_EXTENSIONS.has(context.extension)) {
    return null;
  }

  const renderer = await context.loadSqliteRenderer();
  return {
    type: "rendered",
    renderedHtml: await renderer.renderSqlite(path),
    renderExt: "sqlite",
  };
};

// ipynb는 JSON 전체를 파싱하므로 MAX_NOTEBOOK_BYTES를 넘기는 파일은 읽기 단계에서 제한한다.
const notebookPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!NOTEBOOK_EXTENSIONS.has(context.extension)) {
    return null;
  }

  const content = await context.readFileContent(path, MAX_NOTEBOOK_BYTES);
  const renderer = await context.loadNotebookRenderer();
  return {
    type: "rendered",
    content,
    renderedHtml: await renderer.renderNotebook(content),
    renderExt: "ipynb",
  };
};

// md/markdown은 HTML로 변환하고 html/htm은 원문을 그대로 넘긴다. 스크립트 차단은 화면의 sandbox iframe이 맡는다.
const renderedTextPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!RENDER_EXTENSIONS.has(context.extension)) {
    return null;
  }

  const content = await context.readFileContent(path);

  if (context.extension === "md" || context.extension === "markdown") {
    const renderer = await context.loadMarkdownRenderer();
    return {
      type: "rendered",
      content,
      renderedHtml: await renderer.renderMarkdown(content),
      renderExt: "markdown",
    };
  }

  return {
    type: "rendered",
    content,
    renderedHtml: content,
    renderExt: "html",
  };
};

// 마지막 폴백. 확장자가 없는 파일도 텍스트로 시도한다.
const textPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!TEXT_EXTENSIONS.has(context.extension) && context.extension !== "") {
    return null;
  }

  const content = await context.readFileContent(path);

  let formattedContent = content;
  if (context.extension === "json" || context.extension === "jsonc") {
    try {
      const parsed = JSON.parse(content);
      formattedContent = JSON.stringify(parsed, null, 2);
    } catch {
      // Keep original content if parsing fails
    }
  }

  const highlighter = await context.loadTextHighlighter();
  const highlighted = await highlighter.highlightText(formattedContent, context.extension);

  return highlighted
    ? {
        type: "text",
        content: formattedContent,
        highlightedHtml: highlighted.highlightedHtml,
        language: highlighted.language,
      }
    : {
        type: "text",
        content: formattedContent,
      };
};

const zipPreviewHandler: QuickPreviewHandler = async (path, context) => {
  if (!ARCHIVE_EXTENSIONS.has(context.extension)) {
    return null;
  }

  const renderer = await context.loadZipRenderer();
  const { archive, renderedHtml } = await renderer.renderZip(path);
  return {
    type: "rendered",
    archive,
    renderedHtml,
    renderExt: "zip",
  };
};

// 순서 의존: 특수 형식(asset, office, zip, csv, sqlite, ipynb, md/html)을 먼저 보고 text가 마지막이어야 다른 형식이 평문으로 열리지 않는다.
export const QUICK_PREVIEW_HANDLERS: QuickPreviewHandler[] = [
  assetPreviewHandler,
  officePreviewHandler,
  zipPreviewHandler,
  csvPreviewHandler,
  sqlitePreviewHandler,
  notebookPreviewHandler,
  renderedTextPreviewHandler,
  textPreviewHandler,
];

/** 핸들러를 순서대로 실행해 첫 결과를 반환한다. 아무도 맡지 않으면 unsupported다. */
export const loadPreviewFromHandlers = async (
  path: string,
  context: QuickPreviewHandlerContext
): Promise<PreviewState> => {
  for (const handler of QUICK_PREVIEW_HANDLERS) {
    const preview = await handler(path, context);
    if (preview) {
      return preview;
    }
  }

  return { type: "unsupported" };
};
