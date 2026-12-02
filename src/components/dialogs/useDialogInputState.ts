import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  DialogTarget,
  DialogType,
  DragCopyRequest,
} from "../../store/dialogStore";
import { isCopyMoveDialog } from "../../store/dialogStore";
import type { FileType, PanelState } from "../../types/file";
import { getPathBaseName } from "./dialogTargetPath";

/** 이름 변경 시 선택할 범위의 끝. 확장자는 제외하고 폴더·숨김 파일(.gitignore 등)은 전체를 선택한다. */
export const getRenameSelectionEnd = (name: string, kind: FileType = "file") => {
  if (!name) {
    return 0;
  }

  if (kind === "directory") {
    return name.length;
  }

  if (!name.includes(".")) {
    return name.length;
  }

  if (name.startsWith(".") && name.indexOf(".", 1) === -1) {
    return name.length;
  }

  const extensionIndex = name.lastIndexOf(".");
  if (extensionIndex <= 0) {
    return name.length;
  }

  return extensionIndex;
};

const selectRenameText = (input: HTMLInputElement, kind: FileType = "file") => {
  input.setSelectionRange(0, getRenameSelectionEnd(input.value, kind));
};

interface UseDialogInputStateArgs {
  openDialog: DialogType;
  dialogTarget: DialogTarget | null;
  dragCopyRequest: DragCopyRequest | null;
  dragCopyTargetPath: string;
  isPasteMode: boolean;
  activePanel: PanelState;
  targetPanel: PanelState;
}

/** 다이얼로그 종류별 입력 초기값과 이름 변경 입력창의 선택 범위를 관리하는 훅. */
export const useDialogInputState = ({
  openDialog,
  dialogTarget,
  dragCopyRequest,
  dragCopyTargetPath,
  isPasteMode,
  activePanel,
  targetPanel,
}: UseDialogInputStateArgs) => {
  const [inputValue, setInputValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const appliedRenameSelectionKeyRef = useRef<string | null>(null);

  // 첫 렌더에 이전 값이 깜빡이지 않도록 layout effect로 초기값을 맞춘다.
  // 새 폴더·새 파일 입력은 의도적으로 빈 칸으로 시작한다.
  useLayoutEffect(() => {
    if (openDialog === "copy" && dragCopyRequest) {
      setInputValue(dragCopyTargetPath);
    } else if (isCopyMoveDialog(openDialog)) {
      setInputValue(isPasteMode ? activePanel.currentPath : targetPanel.currentPath);
    } else if (openDialog === "mkdir" || openDialog === "newfile") {
      setInputValue("");
    } else if (openDialog === "rename" && dialogTarget) {
      setInputValue(getPathBaseName(dialogTarget.path));
    } else {
      setInputValue("");
    }
  }, [
    activePanel.currentPath,
    dialogTarget,
    dragCopyRequest,
    dragCopyTargetPath,
    isPasteMode,
    openDialog,
    targetPanel.currentPath,
  ]);

  useEffect(() => {
    if (openDialog !== "rename" || !dialogTarget) {
      appliedRenameSelectionKeyRef.current = null;
    }
  }, [openDialog, dialogTarget]);

  useEffect(() => {
    if (
      openDialog !== "rename" ||
      !dialogTarget ||
      inputValue !== getPathBaseName(dialogTarget.path)
    ) {
      return;
    }

    const input = renameInputRef.current;
    if (!input) {
      return;
    }

    // 포커스/렌더가 끝난 뒤에 선택해야 브라우저의 기본 전체 선택에 덮이지 않는다
    const selectionKey = dialogTarget.path;
    const timeoutId = window.setTimeout(() => {
      selectRenameText(input, dialogTarget.entry?.kind);
      appliedRenameSelectionKeyRef.current = selectionKey;
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [dialogTarget, inputValue, openDialog]);

  // 같은 대상에 대해 이미 선택 범위를 적용했다면 포커스 때 다시 덮어쓰지 않는다
  const handleRenameInputFocus = (input: HTMLInputElement) => {
    if (appliedRenameSelectionKeyRef.current !== dialogTarget?.path) {
      selectRenameText(input, dialogTarget?.entry?.kind);
      appliedRenameSelectionKeyRef.current = dialogTarget?.path ?? null;
    }
  };

  return {
    inputValue,
    setInputValue,
    renameInputRef,
    handleRenameInputFocus,
  };
};
