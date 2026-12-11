import { useCallback, useEffect, useRef, useState } from "react";
import {
  type PreviewState,
  loadPreviewForPath,
  loadSourceHighlightHtml,
} from "./quickPreviewLoader";

interface UseQuickPreviewStateArgs {
  isOpen: boolean;
  filePath: string;
}

export const useQuickPreviewState = ({
  isOpen,
  filePath,
}: UseQuickPreviewStateArgs) => {
  const [preview, setPreview] = useState<PreviewState>({ type: "loading" });
  const [showSource, setShowSource] = useState(false);
  const [sourceHighlightHtml, setSourceHighlightHtml] = useState<string | null>(null);
  const [sourceHighlightError, setSourceHighlightError] = useState<string | null>(null);

  // 가장 최근 요청의 번호. 늦게 끝난 이전 로드가 새 미리보기를 덮어쓰지 않게 한다.
  const loadRequestIdRef = useRef(0);

  useEffect(() => {
    setShowSource(false);
    setSourceHighlightHtml(null);
    setSourceHighlightError(null);
  }, [filePath]);

  const loadPreview = useCallback(async (path: string) => {
    const requestId = ++loadRequestIdRef.current;
    setPreview({ type: "loading" });

    try {
      const nextPreview = await loadPreviewForPath(path);
      if (requestId !== loadRequestIdRef.current) return;
      setPreview(nextPreview);
    } catch (error) {
      console.error("QuickPreview: failed to load file", error);
      if (requestId !== loadRequestIdRef.current) return;
      setPreview({
        type: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen && filePath) {
      void loadPreview(filePath);
    }
    // 닫히거나 경로가 바뀌면 진행 중인 로드를 무효화한다.
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [isOpen, filePath, loadPreview]);

  const isRendered = preview.type === "rendered";
  const canToggleSource = isRendered && Boolean(preview.content);

  useEffect(() => {
    let cancelled = false;

    if (!canToggleSource || !showSource || !preview.content) {
      setSourceHighlightHtml(null);
      setSourceHighlightError(null);
      return () => {
        cancelled = true;
      };
    }

    void loadSourceHighlightHtml(preview.content, preview.renderExt ?? "")
      .then((html) => {
        if (!cancelled) {
          setSourceHighlightHtml(html);
          setSourceHighlightError(null);
        }
      })
      .catch((error) => {
        console.error("QuickPreview: failed to highlight preview source", error);
        if (!cancelled) {
          setSourceHighlightHtml(null);
          setSourceHighlightError(
            error instanceof Error ? error.message : String(error)
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canToggleSource, showSource, preview.content, preview.renderExt]);

  const toggleSource = useCallback(() => {
    setShowSource((value) => !value);
  }, []);

  return {
    preview,
    showSource,
    sourceHighlightHtml,
    sourceHighlightError,
    isRendered,
    canToggleSource,
    toggleSource,
  };
};
