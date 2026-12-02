// DOCX(zip) 안의 word/document.xml에서 문단·표 텍스트만 뽑아 iframe용 HTML로 만든다. 서식·이미지는 표시하지 않는다.
import { convertFileSrc } from "@tauri-apps/api/core";
import { useFileSystem } from "../../../hooks/useFileSystem";

const DOCX_BODY_EMPTY_MESSAGE = "표시할 텍스트를 찾을 수 없습니다.";

const getAppTheme = (): "dark" | "light" =>
  (document.documentElement.dataset.theme as "dark" | "light") ?? "dark";

// 문서 텍스트가 마크업으로 해석되지 않도록 HTML 특수문자를 이스케이프한다.
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

// w: 같은 접두어가 파일마다 달라질 수 있어 접두어 대신 localName으로 비교한다.
const getLocalName = (node: Node) =>
  node.nodeType === Node.ELEMENT_NODE ? (node as Element).localName : "";

const renderInlineNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    return text.trim() ? escapeHtml(text) : "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  switch (element.localName) {
    case "t":
      return escapeHtml(element.textContent ?? "");
    case "tab":
      return "&emsp;";
    case "br":
    case "cr":
      return "<br/>";
    default:
      return Array.from(element.childNodes).map(renderInlineNode).join("");
  }
};

const renderParagraphElement = (paragraph: Element) => {
  const content = Array.from(paragraph.childNodes).map(renderInlineNode).join("").trim();
  if (!content) {
    return "";
  }

  return `<p class="docx-paragraph">${content}</p>`;
};

const renderTableCell = (cell: Element) => {
  const paragraphs = Array.from(cell.children)
    .filter((child) => getLocalName(child) === "p")
    .map((paragraph) => renderParagraphElement(paragraph))
    .filter(Boolean);

  const content = paragraphs.length > 0
    ? paragraphs.join("")
    : `<p class="docx-cell-empty">${DOCX_BODY_EMPTY_MESSAGE}</p>`;

  return `<td>${content}</td>`;
};

// 행(tr)·셀(tc)은 직계 자식만 따라가며, 병합 셀 등 서식 정보는 무시한다.
const renderTableElement = (table: Element) => {
  const rows = Array.from(table.children)
    .filter((child) => getLocalName(child) === "tr")
    .map((row) => {
      const cells = Array.from(row.children)
        .filter((child) => getLocalName(child) === "tc")
        .map((cell) => renderTableCell(cell))
        .join("");

      return cells ? `<tr>${cells}</tr>` : "";
    })
    .filter(Boolean)
    .join("");

  if (!rows) {
    return "";
  }

  return `<div class="docx-table-wrap"><table class="docx-table"><tbody>${rows}</tbody></table></div>`;
};

/** document.xml 문자열을 본문 HTML 조각으로 변환한다. 본문이 비면 안내 문구를 반환한다. */
export const renderDocxDocumentXml = (xmlContent: string): string => {
  const parser = new DOMParser();
  const document = parser.parseFromString(xmlContent, "application/xml");
  const body = document.getElementsByTagNameNS(
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "body"
  )[0] ?? Array.from(document.getElementsByTagName("*")).find((node) => node.localName === "body");

  if (!body) {
    return `<p class="docx-empty">${DOCX_BODY_EMPTY_MESSAGE}</p>`;
  }

  // 최상위 문단(p)과 표(tbl)만 렌더링하고 나머지 요소(섹션 속성 등)는 건너뛴다.
  const blocks = Array.from(body.children)
    .map((child) => {
      switch (child.localName) {
        case "p":
          return renderParagraphElement(child);
        case "tbl":
          return renderTableElement(child);
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("");

  return blocks || `<p class="docx-empty">${DOCX_BODY_EMPTY_MESSAGE}</p>`;
};

export interface DocxRendererOptions {
  readFileBinary?: (filePath: string) => Promise<ArrayBuffer | Uint8Array>;
  convertFileSrcImpl?: (path: string) => string;
  fetchImpl?: typeof fetch;
}

// 기본은 IPC 읽기. IPC가 실패하고 fetchImpl/convertFileSrcImpl이 주어진 경우에만 asset URL로 대체 읽기를 시도한다.
const readBuffer = async (
  filePath: string,
  options: DocxRendererOptions
): Promise<ArrayBuffer | Uint8Array> => {
  if (options.readFileBinary) {
    return options.readFileBinary(filePath);
  }

  try {
    return await useFileSystem().readFileBinary(filePath);
  } catch (error) {
    if (options.fetchImpl || options.convertFileSrcImpl) {
      const convert = options.convertFileSrcImpl ?? convertFileSrc;
      const fetchFn = options.fetchImpl ?? fetch;
      const url = convert(filePath);
      return await fetchFn(url).then((response) => response.arrayBuffer());
    }
    throw error;
  }
};

/** DOCX 파일을 읽어 테마 색이 적용된 완전한 HTML 문서 문자열을 반환한다. */
export const renderDocx = async (
  filePath: string,
  options: DocxRendererOptions = {}
): Promise<string> => {
  const [{ default: JSZip }] = await Promise.all([
    import("jszip"),
  ]);

  const buffer = await readBuffer(filePath, options);
  const zip = await JSZip.loadAsync(buffer);
  const documentEntry = zip.file("word/document.xml");

  if (!documentEntry) {
    throw new Error("DOCX document.xml을 찾을 수 없습니다.");
  }

  const xmlContent = await documentEntry.async("string");
  const bodyHtml = renderDocxDocumentXml(xmlContent);

  // srcDoc iframe은 앱 CSS를 상속하지 않으므로 테마 색을 직접 문자열로 넣는다.
  const isDark = getAppTheme() === "dark";
  const bg = isDark ? "#0d1117" : "#ffffff";
  const fg = isDark ? "#e6edf3" : "#1f2328";
  const borderColor = isDark ? "#30363d" : "#d1d9e0";
  const tableHeaderBg = isDark ? "#161b22" : "#f6f8fa";
  const emptyColor = isDark ? "#6e7681" : "#9ca3af";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif;
    font-size: 14px;
    line-height: 1.7;
    color: ${fg};
    background: ${bg};
    margin: 0;
    padding: 24px 28px;
  }
  .docx-paragraph {
    margin: 0 0 0.9em;
    word-break: break-word;
    white-space: normal;
  }
  .docx-empty,
  .docx-cell-empty {
    color: ${emptyColor};
    font-style: italic;
  }
  .docx-table-wrap {
    overflow-x: auto;
    margin: 1.2em 0;
  }
  .docx-table {
    width: 100%;
    border-collapse: collapse;
    min-width: max-content;
  }
  .docx-table td {
    border: 1px solid ${borderColor};
    padding: 8px 10px;
    vertical-align: top;
    background: ${tableHeaderBg};
  }
  .docx-table .docx-paragraph:last-child {
    margin-bottom: 0;
  }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
};
