// HWPX(zip+XML)의 Contents/section*.xml에서 hp:t 텍스트만 뽑아 섹션 카드로 보여 준다. 서식·표·이미지는 표시하지 않는다.
import {
  buildPreviewHtmlDocument,
  escapeHtml,
  getPreviewTheme,
  HwpxRendererModule,
} from "./shared";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useFileSystem } from "../../../../hooks/useFileSystem";

export interface HwpxRendererOptions {
  readFileBinary?: (filePath: string) => Promise<ArrayBuffer | Uint8Array>;
  fetchImpl?: typeof fetch;
  convertFileSrcImpl?: (path: string) => string;
}

// 기본은 IPC 읽기. IPC가 실패하고 fetchImpl/convertFileSrcImpl이 주어진 경우에만 asset URL로 대체 읽기를 시도한다.
const readBuffer = async (
  filePath: string,
  options: HwpxRendererOptions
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

/** HWPX 파일을 섹션별 텍스트 카드 HTML 문서로 변환한다. */
export const buildHwpxHtml = async (
  filePath: string,
  options: HwpxRendererOptions = {}
): Promise<string> => {
  const [{ default: JSZip }] = await Promise.all([import("jszip")]);
  const theme = getPreviewTheme();

  const buffer = await readBuffer(filePath, options);
  const zip = await JSZip.loadAsync(buffer);

  // section10이 section2보다 앞서지 않도록 숫자 순으로 정렬한다.
  const sectionEntries = Object.keys(zip.files)
    .filter((name) => /^[Cc]ontents\/[Ss]ection\d+\.xml$/.test(name))
    .sort((a, b) => {
      const numA = Number.parseInt(a.match(/\d+/)?.[0] ?? "0", 10);
      const numB = Number.parseInt(b.match(/\d+/)?.[0] ?? "0", 10);
      return numA - numB;
    });

  if (sectionEntries.length === 0) {
    return `<html><body style="color:${theme.muted};font-family:sans-serif;padding:32px;background:${theme.background}">섹션 파일을 찾을 수 없습니다.</body></html>`;
  }

  const sectionsHtml = await Promise.all(
    sectionEntries.map(async (name, index) => {
      const xmlStr = await zip.files[name].async("string");
      const parser = new DOMParser();
      const document = parser.parseFromString(xmlStr, "text/xml");
      const paragraphs: string[] = [];
      const paragraphNodes = document.getElementsByTagName("hp:p");

      // hp:p가 없는 변형 구조면 hp:t를 단락 단위로 직접 모은다(else 분기).
      if (paragraphNodes.length > 0) {
        for (let i = 0; i < paragraphNodes.length; i += 1) {
          const textNodes = paragraphNodes[i].getElementsByTagName("hp:t");
          const line = Array.from(textNodes)
            .map((node) => node.textContent ?? "")
            .join("");

          if (line.trim()) {
            paragraphs.push(line.trim());
          }
        }
      } else {
        const textNodes = document.getElementsByTagName("hp:t");
        for (let i = 0; i < textNodes.length; i += 1) {
          const text = textNodes[i].textContent?.trim();
          if (text) {
            paragraphs.push(text);
          }
        }
      }

      const content =
        paragraphs.length > 0
          ? paragraphs
              .map((paragraph) => `<p class="hwp-para">${escapeHtml(paragraph)}</p>`)
              .join("")
          : `<p class="hwp-empty">( 텍스트 없음 )</p>`;

      return `<div class="section-card">
  <div class="section-header">
    <span class="section-badge">섹션 ${index + 1}</span>
  </div>
  <div class="section-body">${content}</div>
</div>`;
    })
  );

  return buildPreviewHtmlDocument({
    styles: `
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif;
    font-size: 14px; line-height: 1.7; color: ${theme.foreground}; background: ${theme.background}; margin: 0; padding: 20px 24px; }
  .section-card { background: ${theme.codeBackground}; border: 1px solid ${theme.border}; border-radius: 8px; margin-bottom: 14px; overflow: hidden; }
  .section-header { padding: 8px 14px; border-bottom: 1px solid ${theme.divider}; }
  .section-badge { font-size: 11px; font-weight: 600; color: ${theme.badgeBlue}; background: ${theme.badgeBlueBackground}; padding: 2px 8px; border-radius: 10px; }
  .section-body { padding: 12px 16px; }
  .hwp-para { margin: 0 0 6px; font-size: 13px; color: ${theme.foreground}; word-break: break-word; }
  .hwp-para:last-child { margin-bottom: 0; }
  .hwp-empty { font-size: 12px; color: ${theme.muted}; font-style: italic; margin: 0; }
`,
    body: sectionsHtml.join("\n"),
  });
};

export const defaultLoadHwpxRenderer = async (
  options: HwpxRendererOptions = {}
): Promise<HwpxRendererModule> => ({
  renderHwpx: (filePath) => buildHwpxHtml(filePath, options),
});
