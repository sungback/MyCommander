// 미리보기 종류를 가르는 확장자 집합. 핸들러(quickPreviewHandlers)가 이 집합으로 처리 방식을 고른다.
export const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
  "tiff",
  "avif",
]);

export const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "webm",
  "mov",
  "mkv",
  "avi",
  "m4v",
]);

export const RENDER_EXTENSIONS = new Set(["md", "markdown", "html", "htm"]);
export const NOTEBOOK_EXTENSIONS = new Set(["ipynb"]);
export const PDF_EXTENSIONS = new Set(["pdf"]);
export const PPTX_EXTENSIONS = new Set(["pptx"]);
export const HWPX_EXTENSIONS = new Set(["hwpx"]);
export const XLSX_EXTENSIONS = new Set(["xlsx"]);
export const DOCX_EXTENSIONS = new Set(["docx"]);
export const SQLITE_EXTENSIONS = new Set(["db", "sqlite", "sqlite3"]);
export const CSV_EXTENSIONS = new Set(["csv", "tsv"]);
export const ARCHIVE_EXTENSIONS = new Set(["zip"]);

// 텍스트로 읽을 확장자. 여기에 없고 확장자도 있으면 unsupported로 처리된다(확장자 없는 파일은 텍스트로 시도).
export const TEXT_EXTENSIONS = new Set([
  "txt",
  "json",
  "jsonc",
  "ts",
  "tsx",
  "js",
  "jsx",
  "css",
  "scss",
  "sass",
  "less",
  "xml",
  "yaml",
  "yml",
  "toml",
  "rs",
  "py",
  "r",
  "go",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "sh",
  "bash",
  "zsh",
  "fish",
  "env",
  "gitignore",
  "gitattributes",
  "editorconfig",
  "lock",
  "log",
  "sql",
  "graphql",
  "gql",
  "vue",
  "svelte",
  "astro",
  "ini",
  "cfg",
  "conf",
  "config",
  "makefile",
]);

/** 소문자 확장자를 반환한다. 점이 없으면 빈 문자열이고, ".gitignore"는 "gitignore"로 취급된다. */
export const getExtension = (path: string): string => {
  const fileName = path.split(/[\\/]/).pop() ?? "";
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex < 0) {
    return "";
  }

  return fileName.slice(dotIndex + 1).toLowerCase();
};

/** 경로 구분자(/, \\)를 모두 인식해 마지막 이름만 반환한다. */
export const getFileName = (path: string): string =>
  path.split(/[\\/]/).pop() ?? path;

/** 이미지 확장자의 MIME 타입. 모르는 확장자는 octet-stream으로 돌려준다. */
export const getImageMimeType = (extension: string): string => {
  const normalized = extension.toLowerCase();
  switch (normalized) {
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "avif":
      return "image/avif";
    case "bmp":
      return "image/bmp";
    case "ico":
      return "image/x-icon";
    case "tiff":
      return "image/tiff";
    default:
      return "application/octet-stream";
  }
};
