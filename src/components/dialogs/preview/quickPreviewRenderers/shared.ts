// 미리보기 렌더러들이 공유하는 모듈 인터페이스, 테마 색, HTML 도우미.
export type MaybePromise<T> = T | Promise<T>;

export interface TextHighlightResult {
  highlightedHtml: string;
  language?: string;
}

// 아래 *RendererModule 인터페이스는 동적 import한 렌더러를 로더·핸들러가 같은 모양으로 다루게 한다.
export interface TextHighlighterModule {
  highlightText: (content: string, extension: string) => MaybePromise<TextHighlightResult | null>;
  highlightSource: (content: string, renderExt: string) => MaybePromise<string | null>;
  highlightSnippet: (
    content: string,
    language?: string
  ) => MaybePromise<TextHighlightResult | null>;
}

export interface MarkdownRendererModule {
  renderMarkdown: (content: string) => MaybePromise<string>;
}

export interface NotebookRendererModule {
  renderNotebook: (content: string) => MaybePromise<string>;
}

export interface PptxRendererModule {
  renderPptx: (filePath: string) => MaybePromise<string>;
}

export interface HwpxRendererModule {
  renderHwpx: (filePath: string) => MaybePromise<string>;
}

export interface XlsxRendererModule {
  renderXlsx: (filePath: string) => MaybePromise<string>;
}

export interface CsvRendererModule {
  renderCsv: (content: string, extension: string) => MaybePromise<string>;
}

export interface SqliteRendererModule {
  renderSqlite: (filePath: string) => MaybePromise<string>;
}

export interface ZipRendererResult {
  archive: import("../../../../types/zipPreview").ZipArchivePreview;
  renderedHtml: string;
}

export interface ZipRendererModule {
  renderZip: (filePath: string) => MaybePromise<ZipRendererResult>;
}

// 확장자를 highlight.js 언어 이름으로 바꾼다. textHighlighter에서 등록한 언어만 쓸 수 있으며, toml은 ini로 근사한다.
export const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  r: "r",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  css: "css",
  scss: "css",
  sass: "css",
  less: "css",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
};

// 노트북 렌더링·읽기 상한. MAX_NOTEBOOK_BYTES는 파일 읽기 단계에서, 나머지는 렌더링 단계에서 적용된다.
export const MAX_NOTEBOOK_CELLS = 100;
export const MAX_OUTPUT_BYTES = 50 * 1024;
export const MAX_NOTEBOOK_BYTES = 5 * 1024 * 1024;
export const MARKDOWN_LINK_COLOR = {
  dark: "#58a6ff",
  light: "#0969da",
} as const;

export const getAppTheme = (): "dark" | "light" =>
  (document.documentElement.dataset.theme as "dark" | "light") ?? "dark";

export interface PreviewTheme {
  isDark: boolean;
  background: string;
  foreground: string;
  border: string;
  codeBackground: string;
  blockquote: string;
  link: string;
  muted: string;
  divider: string;
  outputBackground: string;
  alternateBackground: string;
  badgeBlue: string;
  badgeBlueBackground: string;
  badgeGreen: string;
  badgeGreenBackground: string;
  errorBackground: string;
  errorForeground: string;
}

/** iframe srcDoc은 앱 CSS를 상속하지 않으므로, 현재 앱 테마에 맞는 색을 값으로 계산해 돌려준다. */
export const getPreviewTheme = (): PreviewTheme => {
  const isDark = getAppTheme() === "dark";

  return {
    isDark,
    background: isDark ? "#0d1117" : "#ffffff",
    foreground: isDark ? "#e6edf3" : "#1f2328",
    border: isDark ? "#30363d" : "#d1d9e0",
    codeBackground: isDark ? "#161b22" : "#f6f8fa",
    blockquote: isDark ? "#8b949e" : "#636c76",
    link: isDark ? MARKDOWN_LINK_COLOR.dark : MARKDOWN_LINK_COLOR.light,
    muted: isDark ? "#6e7681" : "#9ca3af",
    divider: isDark ? "#21262d" : "#e1e4e8",
    outputBackground: isDark ? "#0d1117" : "#f8f9fa",
    alternateBackground: isDark ? "#0d1117" : "#f8fafc",
    badgeBlue: isDark ? "#58a6ff" : "#0969da",
    badgeBlueBackground: isDark ? "rgba(88,166,255,0.12)" : "rgba(9,105,218,0.1)",
    badgeGreen: isDark ? "#3fb950" : "#1a7f37",
    badgeGreenBackground: isDark ? "rgba(63,185,80,0.12)" : "rgba(26,127,55,0.1)",
    errorBackground: isDark ? "#1f0a0a" : "#fff5f5",
    errorForeground: isDark ? "#ff7b72" : "#d73a49",
  };
};

/** 렌더러별 styles와 body를 공통 HTML 문서 틀로 감싼다. */
export const buildPreviewHtmlDocument = ({
  styles,
  body,
}: {
  styles: string;
  body: string;
}): string => `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; }
${styles}
</style>
</head>
<body>${body}</body>
</html>`;

export const joinSource = (src: string | string[]): string =>
  Array.isArray(src) ? src.join("") : src;

// 따옴표는 변환하지 않으므로 속성값에는 쓰지 않는다.
export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

// ANSI 색상 시퀀스는 색을 입히지 않고 이스케이프 후 제거만 한다.
export const ansiToHtml = (value: string): string =>
  escapeHtml(value).replace(/\x1b\[[0-9;]*m/g, "");
