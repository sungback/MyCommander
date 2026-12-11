// 사용자가 직접 요청한 폴더 크기 계산(진행률 표시·취소 지원)을 경로별로 한 번에 하나씩 관리한다.
import { listen } from "@tauri-apps/api/event";
import type {
  DirectorySizeProgressEvent,
  DirectorySizeScanResult,
} from "./tauriCommands/fileCommands";
import { recordScannedChildSizes } from "../store/scannedChildSizes";
import type {
  ConfirmedDirectorySizeStatus,
  DirectorySizeStatus,
  PanelId,
} from "../types/file";

type PersistentEstimateStatus = Extract<DirectorySizeStatus, "estimated" | "partial">;

// 정확 계산 결과를 패널에 반영한다. status를 생략하면 exact로 저장한다.
export type UpdateEntrySizeHandler = (
  panelId: PanelId,
  path: string,
  size: number,
  scanStartedAt?: number,
  status?: ConfirmedDirectorySizeStatus
) => void;

interface ManualDirectorySizeScanCallbacks {
  setEntrySizeStatus: (
    panelId: PanelId,
    path: string,
    status: DirectorySizeStatus
  ) => void;
  updateEntrySize: UpdateEntrySizeHandler;
  updateEntrySizeEstimate: (
    panelId: PanelId,
    path: string,
    size: number,
    status: PersistentEstimateStatus
  ) => void;
  updateEntrySizeProgress: (panelId: PanelId, path: string, size: number) => void;
}

export interface ManualDirectorySizeScanArgs
  extends ManualDirectorySizeScanCallbacks {
  cancelDirSizeScan: (scanId: string) => Promise<void>;
  panelId: PanelId;
  path: string;
  scanDirSize: (path: string, scanId: string) => Promise<DirectorySizeScanResult>;
}

export interface ManualDirectorySizeScanOutcome {
  status: "completed" | "cancelled";
  size?: number;
  isPartial?: boolean;
  // 권한이 없어 읽지 못한 항목이 있어 size가 하한값이면 true
  isLimited?: boolean;
}

interface ActiveManualDirectorySizeScan extends ManualDirectorySizeScanCallbacks {
  cancelDirSizeScan: (scanId: string) => Promise<void>;
  cancelRequested: boolean;
  lastSize: number | null;
  panelId: PanelId;
  path: string;
  scanId: string;
}

// 진행 이벤트는 scanId로, 중복 요청 차단은 경로로 찾아야 해서 맵을 둘로 둔다.
const activeScansById = new Map<string, ActiveManualDirectorySizeScan>();
const activeScanIdsByPath = new Map<string, string>();
let progressListenerReady: Promise<void> | null = null;
let progressUnlisten: (() => void) | null = null;
let scanSequence = 0;

// 같은 폴더가 NFC/NFD로 달리 들어와도 한 스캔으로 취급하기 위한 키(파일명 자체는 변환하지 않는다).
const normalizePathKey = (path: string) => path.normalize("NFC");

// 취소는 백엔드가 오류로 돌려주므로 메시지로 일반 실패와 구분한다.
const isCancellationError = (error: unknown) => {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";

  return message.toLowerCase().includes("cancel");
};

// 진행 이벤트 리스너는 한 번만 등록해 모든 스캔이 공유한다.
const ensureProgressListener = () => {
  if (!progressListenerReady) {
    progressListenerReady = listen<DirectorySizeProgressEvent>(
      "dir-size-progress",
      (event) => {
        const active = activeScansById.get(event.payload.scanId);
        if (!active || event.payload.completed || event.payload.path !== active.path) {
          return;
        }

        active.lastSize = event.payload.size;
        active.updateEntrySizeProgress(
          active.panelId,
          active.path,
          event.payload.size
        );
      }
    )
      .then((unlisten) => {
        progressUnlisten = unlisten;
      })
      .catch((error) => {
        console.error("Failed to listen for manual directory size progress:", error);
      });
  }

  return progressListenerReady;
};

// 테스트 전용: 모듈 전역 상태를 초기화한다.
export const __resetManualDirectorySizeScansForTests = () => {
  activeScansById.clear();
  activeScanIdsByPath.clear();
  progressUnlisten?.();
  progressUnlisten = null;
  progressListenerReady = null;
  scanSequence = 0;
};

// 취소 시 이미 받은 진행 크기가 있으면 하한 추정(partial)으로 남기고, 없으면 unknown으로 되돌린다.
const finishCancelledScan = (active: ActiveManualDirectorySizeScan) => {
  if (active.lastSize !== null) {
    active.updateEntrySizeEstimate(
      active.panelId,
      active.path,
      active.lastSize,
      "partial"
    );
  } else {
    active.setEntrySizeStatus(active.panelId, active.path, "unknown");
  }
};

export const isManualDirectorySizeScanActive = (path: string) => {
  const scanId = activeScanIdsByPath.get(normalizePathKey(path));
  return Boolean(scanId && activeScansById.has(scanId));
};

export const cancelManualDirectorySizeScan = async (path: string) => {
  const scanId = activeScanIdsByPath.get(normalizePathKey(path));
  if (!scanId) {
    return false;
  }

  const active = activeScansById.get(scanId);
  if (!active) {
    activeScanIdsByPath.delete(normalizePathKey(path));
    return false;
  }

  active.cancelRequested = true;
  finishCancelledScan(active);
  await active.cancelDirSizeScan(scanId);
  return true;
};

/** 폴더 크기를 계산하며 진행 크기를 패널에 반영한다. 같은 경로가 이미 계산 중이면 새로 시작하지 않고 completed만 돌려준다. */
export const scanDirectorySizeWithProgress = async ({
  cancelDirSizeScan,
  panelId,
  path,
  scanDirSize,
  setEntrySizeStatus,
  updateEntrySize,
  updateEntrySizeEstimate,
  updateEntrySizeProgress,
}: ManualDirectorySizeScanArgs): Promise<ManualDirectorySizeScanOutcome> => {
  const pathKey = normalizePathKey(path);
  const existingScanId = activeScanIdsByPath.get(pathKey);
  if (existingScanId && activeScansById.has(existingScanId)) {
    return { status: "completed" };
  }

  await ensureProgressListener();

  const scanId = `manual-dir-size-${panelId}-${Date.now()}-${scanSequence++}`;
  const active: ActiveManualDirectorySizeScan = {
    cancelDirSizeScan,
    cancelRequested: false,
    lastSize: null,
    panelId,
    path,
    scanId,
    setEntrySizeStatus,
    updateEntrySize,
    updateEntrySizeEstimate,
    updateEntrySizeProgress,
  };

  activeScansById.set(scanId, active);
  activeScanIdsByPath.set(pathKey, scanId);
  setEntrySizeStatus(panelId, path, "calculating");

  try {
    const result = await scanDirSize(path, scanId);
    recordScannedChildSizes(result, path);

    // 일부만 읽은 정확 계산은 재시도를 반복하는 partial이 아니라 하한값 limited로 저장한다.
    const isLimited = !result.isPartial && result.inaccessibleCount > 0;
    if (result.isPartial) {
      updateEntrySizeEstimate(panelId, path, result.size, "partial");
    } else {
      updateEntrySize(
        panelId,
        path,
        result.size,
        result.startedAtMs,
        isLimited ? "limited" : "exact"
      );
    }

    return {
      status: "completed",
      size: result.size,
      isPartial: result.isPartial,
      isLimited,
    };
  } catch (error) {
    if (active.cancelRequested || isCancellationError(error)) {
      finishCancelledScan(active);
      return {
        status: "cancelled",
        size: active.lastSize ?? undefined,
        isPartial: active.lastSize !== null,
      };
    }

    setEntrySizeStatus(panelId, path, "error");
    throw error;
  } finally {
    activeScansById.delete(scanId);
    if (activeScanIdsByPath.get(pathKey) === scanId) {
      activeScanIdsByPath.delete(pathKey);
    }
  }
};
