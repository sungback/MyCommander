// 빠른 미리보기 다이얼로그의 최상위 컨테이너. 상태는 useQuickPreviewState, 화면 조각은 QuickPreviewDialogViews가 맡는다.
import React, { useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useDialogStore } from "../../../store/dialogStore";
import { getFileName } from "./quickPreviewLoader";
import { getPreviewStatusContent } from "./quickPreviewStatus";
import {
  QuickPreviewBody,
  QuickPreviewFooter,
  QuickPreviewHeader,
} from "./QuickPreviewDialogViews";
import { useQuickPreviewState } from "./useQuickPreviewState";
import { useZipExtraction } from "./useZipExtraction";

/** Space로 여는 빠른 미리보기 다이얼로그. 열림 여부는 dialogStore의 "preview" 대상으로 결정한다. */
export const QuickPreviewDialog: React.FC = () => {
  const { openDialog, dialogTarget, closeDialog } = useDialogStore();
  const isOpen = openDialog === "preview" && dialogTarget != null;
  const filePath = dialogTarget?.path ?? "";
  const fileName = getFileName(filePath);

  const {
    preview,
    showSource,
    sourceHighlightHtml,
    sourceHighlightError,
    isRendered,
    canToggleSource,
    toggleSource,
  } = useQuickPreviewState({ isOpen, filePath });
  const extractZipEntries = useZipExtraction(filePath);
  // 닫힐 때 dialogTarget이 이미 비어 있어도 포커스를 돌려줄 패널 id를 기억해 둔다.
  const lastTargetPanelRef = useRef<string | null>(null);

  useEffect(() => {
    if (dialogTarget?.panelId) {
      lastTargetPanelRef.current = dialogTarget.panelId;
    }
  }, [dialogTarget]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    // 패널의 키 처리보다 먼저 받도록 아래에서 capture 단계로 등록한다. 여기서 Space를 닫기 키로 소비한다.
    const handleKeyDown = (event: KeyboardEvent) => {
      // ZIP 선택 체크박스·버튼의 Space는 조작 키이고, 검색창의 Space는 입력 문자다.
      if (
        event.target instanceof Element &&
        event.target.closest(
          "[data-zip-select], input:not([type='checkbox']):not([type='radio']), textarea"
        )
      ) {
        return;
      }
      if (event.key === " " || event.code === "Space") {
        event.preventDefault();
        event.stopPropagation();
        closeDialog();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [isOpen, closeDialog]);

  const previewStatus = getPreviewStatusContent(preview);

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && closeDialog()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40 backdrop-blur-sm" />
        <Dialog.Content
          // Radix의 기본 포커스 복귀를 막고, 미리보기를 연 패널로 직접 포커스를 돌려준다.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const targetPanelId = dialogTarget?.panelId || lastTargetPanelRef.current;
            if (targetPanelId) {
              const panelElement = document.querySelector(
                `[data-panel-id="${targetPanelId}"]`
              ) as HTMLElement | null;

              if (panelElement) {
                setTimeout(() => {
                  panelElement.focus({ preventScroll: true });
                }, 10);
              }
            }
          }}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 flex flex-col bg-bg-panel border border-border-color rounded-lg shadow-2xl focus:outline-none"
          style={{ width: "min(95vw, 1280px)", height: "min(95vh, 900px)" }}
        >
          <QuickPreviewHeader
            preview={preview}
            fileName={fileName}
            isRendered={isRendered}
            canToggleSource={canToggleSource}
            showSource={showSource}
            onToggleSource={toggleSource}
            onClose={closeDialog}
          />
          <QuickPreviewBody
            preview={preview}
            previewStatus={previewStatus}
            fileName={fileName}
            filePath={filePath}
            showSource={showSource}
            sourceHighlightHtml={sourceHighlightHtml}
            sourceHighlightError={sourceHighlightError}
            onExtractZipEntries={extractZipEntries}
          />
          <QuickPreviewFooter filePath={filePath} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
