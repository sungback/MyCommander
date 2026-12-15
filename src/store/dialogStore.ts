// 앱 전체에서 한 번에 하나만 열리는 대화상자와 그 입력 데이터를 관리하는 스토어.
import { create } from "zustand";
import type { FileCompareTargets } from "../features/fileCompare";
import { MultiRenameSession } from "../features/multiRename";
import { FileEntry } from "../types/file";

export type WildcardSelectMode = "select" | "unselect";
export type ChecksumDialogMode = "generate" | "verify";

// null이면 열린 대화상자가 없다.
export type DialogType =
  | "copy"
  | "move"
  | "mkdir"
  | "newfile"
  | "rename"
  | "delete"
  | "permanentDelete"
  | "search"
  | "preview"
  | "info"
  | "attributes"
  | "sync"
  | "multirename"
  | "progress"
  | "jobcenter"
  | "settings"
  | "commandPalette"
  | "update"
  | "wildcardSelect"
  | "checksum"
  | "duplicates"
  | "fileCompare"
  | null;

export type CopyMoveDialogType = Extract<DialogType, "copy" | "move">;

export interface DialogTarget {
  panelId: "left" | "right";
  path: string;
  entry?: FileEntry;
}

// 드래그 앤 드롭으로 시작한 복사 요청(대화상자에서 확인 후 실행).
export interface DragCopyRequest {
  sourcePanelId: "left" | "right";
  targetPanelId: "left" | "right";
  sourcePaths: string[];
  targetPath: string;
}

export interface DialogState {
  // 대화상자별 입력 데이터. 열기 함수가 관련 없는 값을 함께 비워 이전 값이 남지 않게 한다.
  openDialog: DialogType;
  dialogTarget: DialogTarget | null;
  dragCopyRequest: DragCopyRequest | null;
  multiRenameSession: MultiRenameSession | null;
  fileCompareTargets: FileCompareTargets | null;
  // 클립보드 붙여넣기(openPasteDialog)로 연 복사/이동 대화상자인지 여부.
  isPasteMode: boolean;
  wildcardMode: WildcardSelectMode;
  checksumMode: ChecksumDialogMode;
  setOpenDialog: (dialog: DialogType) => void;
  openWildcardDialog: (mode?: WildcardSelectMode) => void;
  openChecksumDialog: (mode: ChecksumDialogMode) => void;
  openDuplicatesDialog: () => void;
  openRenameDialog: (target: DialogTarget) => void;
  openInfoDialog: (target: DialogTarget) => void;
  openAttributesDialog: (target: DialogTarget) => void;
  openMultiRenameDialog: (session: MultiRenameSession) => void;
  openPreviewDialog: (target: DialogTarget) => void;
  openFileCompareDialog: (targets: FileCompareTargets) => void;
  openDragCopyDialog: (request: DragCopyRequest) => void;
  openPasteDialog: (dialog: CopyMoveDialogType) => void;
  closeDialog: () => void;
}

export const isCopyMoveDialog = (
  dialog: DialogType
): dialog is CopyMoveDialogType => dialog === "copy" || dialog === "move";

export const getCopyMoveDialogKind = (
  dialog: DialogType
): CopyMoveDialogType | null => (isCopyMoveDialog(dialog) ? dialog : null);

// 붙여넣기로 연 복사/이동 대화상자인지 확인한다.
export const isPasteCopyMoveDialogState = (
  state: Pick<DialogState, "openDialog" | "isPasteMode">
) => state.isPasteMode && isCopyMoveDialog(state.openDialog);

export const useDialogStore = create<DialogState>((set) => ({
  openDialog: null,
  dialogTarget: null,
  dragCopyRequest: null,
  multiRenameSession: null,
  fileCompareTargets: null,
  isPasteMode: false,
  wildcardMode: "select",
  checksumMode: "generate",
  setOpenDialog: (dialog) =>
    set({
      openDialog: dialog,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      fileCompareTargets: null,
      isPasteMode: false,
    }),
  openWildcardDialog: (wildcardMode = "select") =>
    set({
      openDialog: "wildcardSelect",
      wildcardMode,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      isPasteMode: false,
    }),
  openChecksumDialog: (checksumMode) =>
    set({
      openDialog: "checksum",
      checksumMode,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      isPasteMode: false,
    }),
  openDuplicatesDialog: () =>
    set({
      openDialog: "duplicates",
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      isPasteMode: false,
    }),
  openRenameDialog: (dialogTarget) =>
    set({ openDialog: "rename", dialogTarget, dragCopyRequest: null, isPasteMode: false }),
  openInfoDialog: (dialogTarget) =>
    set({ openDialog: "info", dialogTarget, dragCopyRequest: null, isPasteMode: false }),
  openAttributesDialog: (dialogTarget) =>
    set({ openDialog: "attributes", dialogTarget, dragCopyRequest: null, isPasteMode: false }),
  openPreviewDialog: (dialogTarget) =>
    set({ openDialog: "preview", dialogTarget, dragCopyRequest: null, isPasteMode: false }),
  openFileCompareDialog: (fileCompareTargets) =>
    set({
      openDialog: "fileCompare",
      fileCompareTargets,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      isPasteMode: false,
    }),
  openMultiRenameDialog: (multiRenameSession) =>
    set({ openDialog: "multirename", multiRenameSession, dragCopyRequest: null, isPasteMode: false }),
  openDragCopyDialog: (dragCopyRequest) =>
    set({
      openDialog: "copy",
      dialogTarget: null,
      dragCopyRequest,
      multiRenameSession: null,
      isPasteMode: false,
    }),
  openPasteDialog: (dialog) =>
    set({
      openDialog: dialog,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      isPasteMode: true,
    }),
  closeDialog: () =>
    set({
      openDialog: null,
      dialogTarget: null,
      dragCopyRequest: null,
      multiRenameSession: null,
      fileCompareTargets: null,
      isPasteMode: false,
    }),
}));
