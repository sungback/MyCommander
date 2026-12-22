// 빠른 미리보기 다이얼로그의 헤더·본문·푸터 화면 조각. 미리보기 종류(PreviewState.type)별 표시를 한곳에서 분기한다.
import React, { useCallback, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertCircle,
  Code2,
  Eye,
  FileText,
  ImageIcon,
  Loader2,
  VideoIcon,
  X,
} from "lucide-react";
import { useFileSystem } from "../../../hooks/useFileSystem";
import { getExtension, getImageMimeType } from "./quickPreviewFileTypes";
import { QuickPreviewJsonView } from "./QuickPreviewJsonView";
import { QuickPreviewZipView } from "./QuickPreviewZipView";
import type { ZipEntrySelection } from "../../../types/zipPreview";
import { QuickPreviewPdfView } from "./pdf/QuickPreviewPdfView";
import { QuickPreviewPptxView } from "./pptx/QuickPreviewPptxView";
import type { PreviewState } from "./quickPreviewLoader";
import type { PreviewStatusContent } from "./quickPreviewStatus";

// 로딩·미지원·오류 상태를 아이콘으로 구분한다.
const getStatusIcon = (status: PreviewStatusContent) => {
  if (status.kind === "loading") {
    return <Loader2 size={24} className="animate-spin" />;
  }

  if (status.kind === "unsupported") {
    return <FileText size={24} />;
  }

  return <AlertCircle size={24} className="text-red-500" />;
};

const getHeaderIcon = (preview: PreviewState, isRendered: boolean) => {
  if (preview.type === "image") {
    return <ImageIcon size={14} className="text-text-secondary shrink-0" />;
  }

  if (preview.type === "video") {
    return <VideoIcon size={14} className="text-text-secondary shrink-0" />;
  }

  if (isRendered) {
    return <Eye size={14} className="text-text-secondary shrink-0" />;
  }

  return <FileText size={14} className="text-text-secondary shrink-0" />;
};

interface QuickPreviewHeaderProps {
  preview: PreviewState;
  fileName: string;
  isRendered: boolean;
  canToggleSource: boolean;
  showSource: boolean;
  onToggleSource: () => void;
  onClose: () => void;
}

/** 파일명, 형식 배지, 소스/렌더링 전환 및 닫기 버튼을 그리는 헤더. */
export const QuickPreviewHeader: React.FC<QuickPreviewHeaderProps> = ({
  preview,
  fileName,
  isRendered,
  canToggleSource,
  showSource,
  onToggleSource,
  onClose,
}) => (
  <div className="flex items-center justify-between px-4 py-3 border-b border-border-color shrink-0">
    <div className="flex items-center gap-2 min-w-0">
      {getHeaderIcon(preview, isRendered)}
      {preview.type === "pdf" && (
        <span className="shrink-0 text-xs text-red-400 bg-red-500/10 px-1.5 py-0.5 rounded font-mono">
          PDF
        </span>
      )}
      {preview.type === "pptx" && (
        <span className="shrink-0 text-xs text-orange-400 bg-orange-500/10 px-1.5 py-0.5 rounded font-mono">
          PPTX
        </span>
      )}
      <Dialog.Title className="text-sm font-medium text-text-primary truncate">
        {fileName}
      </Dialog.Title>
      {preview.language && (
        <span
          className={`shrink-0 text-xs px-1.5 py-0.5 rounded font-mono font-medium ${
            preview.language === "json"
              ? "text-amber-400 bg-amber-500/10 border border-amber-500/20"
              : "text-text-secondary bg-bg-secondary"
          }`}
        >
          {preview.language}
        </span>
      )}
      {preview.renderExt && (
        <span
          className={`shrink-0 text-xs px-1.5 py-0.5 rounded font-mono font-medium ${
            preview.renderExt === "zip"
              ? "text-sky-400 bg-sky-500/10 border border-sky-500/20"
              : "text-text-secondary bg-bg-secondary"
          }`}
        >
          {preview.renderExt}
        </span>
      )}
    </div>
    <div className="flex items-center gap-1 ml-4 shrink-0">
      {canToggleSource && (
        <button
          onClick={onToggleSource}
          className="flex items-center gap-1 px-2 py-1 text-xs rounded border border-border-color text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors"
          title={showSource ? "렌더링 보기" : "소스 보기"}
        >
          {showSource ? <Eye size={12} /> : <Code2 size={12} />}
          <span>{showSource ? "렌더링" : "소스"}</span>
        </button>
      )}
      <button
        onClick={onClose}
        className="p-1 rounded hover:bg-bg-hover text-text-secondary hover:text-text-primary transition-colors"
        aria-label="Close preview"
      >
        <X size={14} />
      </button>
    </div>
  </div>
);

interface QuickPreviewStatusViewProps {
  status: PreviewStatusContent;
}

const QuickPreviewStatusView: React.FC<QuickPreviewStatusViewProps> = ({ status }) => (
  <div className="flex flex-col items-center justify-center h-64 gap-3 px-6 text-center text-text-secondary">
    {getStatusIcon(status)}
    <div className="space-y-1">
      <p className="text-sm font-medium text-text-primary">{status.title}</p>
      <p className="text-xs">{status.description}</p>
    </div>
    {status.detail && (
      <p className="max-w-xs break-all font-mono text-xs text-red-400">
        {status.detail}
      </p>
    )}
  </div>
);

interface QuickPreviewImageViewProps {
  initialSrc: string;
  filePath?: string;
  fileName: string;
  readFileBinary?: (path: string) => Promise<ArrayBuffer>;
}

/** 이미지 뷰. asset URL 로딩이 실패하면 바이너리를 직접 읽어 Blob URL로 한 번만 재시도한다. */
export const QuickPreviewImageView: React.FC<QuickPreviewImageViewProps> = ({
  initialSrc,
  filePath,
  fileName,
  readFileBinary,
}) => {
  const { readFileBinary: fsReadFileBinary } = useFileSystem();
  const [currentSrc, setCurrentSrc] = useState(initialSrc);
  const [isFallbackLoading, setIsFallbackLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  // 대체 읽기를 한 번만 시도하게 막는 플래그. 실패가 반복되며 무한 재시도하는 것을 방지한다.
  const attemptedFallbackRef = useRef(false);
  // 대체 읽기로 만든 Blob URL. 파일이 바뀌거나 언마운트될 때 해제해 메모리 누수를 막는다.
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    setCurrentSrc(initialSrc);
    setIsFallbackLoading(false);
    setHasError(false);
    setErrorDetail(null);
    attemptedFallbackRef.current = false;

    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [initialSrc, filePath]);

  const handleImageError = useCallback(async () => {
    if (attemptedFallbackRef.current || !filePath) {
      setHasError(true);
      return;
    }

    attemptedFallbackRef.current = true;
    setIsFallbackLoading(true);

    try {
      const readBinary = readFileBinary ?? fsReadFileBinary;
      const buffer = await readBinary(filePath);
      const ext = getExtension(filePath);
      const mimeType = getImageMimeType(ext);
      const blob = new Blob([buffer], { type: mimeType });
      const objectUrl = URL.createObjectURL(blob);

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      objectUrlRef.current = objectUrl;
      setCurrentSrc(objectUrl);
      setIsFallbackLoading(false);
    } catch (error) {
      setIsFallbackLoading(false);
      setHasError(true);
      setErrorDetail(error instanceof Error ? error.message : String(error));
    }
  }, [filePath, readFileBinary, fsReadFileBinary]);

  if (hasError) {
    return (
      <QuickPreviewStatusView
        status={{
          kind: "error",
          title: "이미지를 불러오지 못했습니다",
          description: "파일이 손상되었거나 접근 권한이 없습니다.",
          detail: errorDetail ?? undefined,
        }}
      />
    );
  }

  if (isFallbackLoading) {
    return (
      <QuickPreviewStatusView
        status={{
          kind: "loading",
          title: "이미지를 불러오는 중입니다",
          description: "파일 데이터를 직접 읽어오고 있습니다.",
        }}
      />
    );
  }

  return (
    <div className="flex items-center justify-center p-4 overflow-auto flex-1">
      <img
        src={currentSrc}
        alt={fileName}
        className="max-w-full max-h-full object-contain rounded select-none"
        draggable={false}
        onError={() => void handleImageError()}
      />
    </div>
  );
};

interface QuickPreviewBodyProps {
  preview: PreviewState;
  previewStatus: PreviewStatusContent | null;
  fileName: string;
  filePath?: string;
  showSource: boolean;
  sourceHighlightHtml: string | null;
  sourceHighlightError: string | null;
  readFileBinary?: (path: string) => Promise<ArrayBuffer>;
  onExtractZipEntries?: (entries: ZipEntrySelection[]) => Promise<void>;
}

/** 미리보기 종류에 따라 이미지·영상·PDF·PPTX·렌더링 결과·텍스트 화면 중 하나를 고른다. */
export const QuickPreviewBody: React.FC<QuickPreviewBodyProps> = ({
  preview,
  previewStatus,
  fileName,
  filePath,
  showSource,
  sourceHighlightHtml,
  sourceHighlightError,
  readFileBinary,
  onExtractZipEntries,
}) => (
  <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
    {previewStatus && <QuickPreviewStatusView status={previewStatus} />}

    {preview.type === "image" && preview.src && (
      <QuickPreviewImageView
        initialSrc={preview.src}
        filePath={filePath}
        fileName={fileName}
        readFileBinary={readFileBinary}
      />
    )}

    {preview.type === "video" && preview.src && (
      <div className="flex items-center justify-center flex-1 bg-black">
        <video
          src={preview.src}
          controls
          className="max-w-full max-h-full"
          style={{ maxHeight: "calc(100% - 0px)" }}
        >
          지원하지 않는 형식입니다.
        </video>
      </div>
    )}

    {preview.type === "pdf" && preview.src && (
      <QuickPreviewPdfView
        src={preview.src}
        filePath={filePath ?? ""}
        readFileBinary={readFileBinary}
      />
    )}

    {preview.type === "pptx" && preview.src && (
      <QuickPreviewPptxView
        src={preview.src}
        filePath={filePath ?? ""}
        readFileBinary={readFileBinary}
      />
    )}

    {preview.type === "rendered" && !showSource && (
      preview.renderExt === "zip" && preview.archive ? (
        <QuickPreviewZipView
          key={filePath}
          archive={preview.archive}
          onExtract={onExtractZipEntries}
        />
      ) : preview.renderedHtml ? (
        <iframe
          srcDoc={preview.renderedHtml}
          className="w-full flex-1 border-none"
          // allow-scripts를 주지 않아 렌더링된 HTML(문서·노트북 출력 등)의 스크립트가 실행되지 않는다.
          sandbox="allow-same-origin"
          title="rendered preview"
        />
      ) : null
    )}

    {preview.type === "rendered" && showSource && (
      sourceHighlightHtml ? (
        <pre className="flex-1 overflow-auto text-xs font-mono leading-relaxed m-0 select-text">
          <code
            className="hljs block p-4 min-h-full select-text"
            dangerouslySetInnerHTML={{ __html: sourceHighlightHtml }}
          />
        </pre>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          {sourceHighlightError ? (
            <div
              role="status"
              className="border-b border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-100"
            >
              소스 하이라이트를 적용하지 못해 원문으로 표시합니다: {sourceHighlightError}
            </div>
          ) : null}
          <pre className="flex-1 overflow-auto p-4 text-xs font-mono text-text-primary whitespace-pre-wrap break-words leading-relaxed select-text">
            {preview.content}
          </pre>
        </div>
      )
    )}

    {preview.type === "text" && (
      preview.language === "json" ? (
        <QuickPreviewJsonView
          content={preview.content ?? ""}
          highlightedHtml={preview.highlightedHtml}
        />
      ) : preview.highlightedHtml ? (
        <pre className="flex-1 overflow-auto text-xs font-mono leading-relaxed m-0 select-text">
          <code
            className="hljs block p-4 min-h-full select-text"
            dangerouslySetInnerHTML={{ __html: preview.highlightedHtml }}
          />
        </pre>
      ) : (
        <pre className="flex-1 overflow-auto p-4 text-xs font-mono text-text-primary whitespace-pre-wrap break-words leading-relaxed select-text">
          {preview.content}
        </pre>
      )
    )}
  </div>
);

interface QuickPreviewFooterProps {
  filePath: string;
}

/** 파일 경로와 닫기 단축키 안내를 보여 주는 푸터. */
export const QuickPreviewFooter: React.FC<QuickPreviewFooterProps> = ({ filePath }) => (
  <div className="px-4 py-2 border-t border-border-color shrink-0 flex justify-between items-center">
    <span className="text-xs text-text-secondary font-mono truncate">{filePath}</span>
    <span className="text-xs text-text-secondary shrink-0 ml-4">
      Press{" "}
      <kbd className="px-1 py-0.5 bg-bg-secondary border border-border-color rounded text-xs">
        Space
      </kbd>
      {" "}or{" "}
      <kbd className="px-1 py-0.5 bg-bg-secondary border border-border-color rounded text-xs">
        Esc
      </kbd>
      {" "}to close
    </span>
  </div>
);
