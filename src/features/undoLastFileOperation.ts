// 마지막 이름 변경·이동을 되돌리고 패널 갱신과 결과 토스트까지 처리한다. 팔레트와 단축키가 함께 쓴다.
import { getErrorMessage } from "../hooks/useFileSystem";
import { useFileOperationUndoStore } from "../store/fileOperationUndoStore";
import { refreshPanelsForDirectories } from "../store/panelRefresh";
import { showTransientToast } from "../store/toastStore";
import {
  getUndoRefreshDirectories,
  undoFileOperation,
  type FileOperationMoveClient,
} from "./fileOperationJobs";

// 되돌리는 중에 다시 호출되면(키를 누르고 있는 경우 등) 같은 항목을 두 번 되돌리지 않도록 막는다.
let isUndoRunning = false;

export const undoLastFileOperation = async (client: FileOperationMoveClient) => {
  if (isUndoRunning) {
    return;
  }

  const operation = useFileOperationUndoStore.getState().lastOperation;
  if (!operation) {
    showTransientToast("되돌릴 이름 변경·이동이 없습니다.");
    return;
  }

  isUndoRunning = true;
  const refreshDirectories = getUndoRefreshDirectories(operation);
  try {
    await undoFileOperation(client, operation);
    refreshPanelsForDirectories(refreshDirectories);
    showTransientToast("마지막 파일 작업을 되돌렸습니다.");
  } catch (error) {
    console.error("Failed to undo last file operation:", error);
    // 실패해도 일부 변경이 남았을 수 있으므로 패널은 갱신한다.
    refreshPanelsForDirectories(refreshDirectories);
    showTransientToast(getErrorMessage(error, "파일 작업을 되돌리지 못했습니다."), {
      tone: "error",
    });
  } finally {
    isUndoRunning = false;
  }
};
