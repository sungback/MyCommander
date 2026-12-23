import { showTransientToast } from "../store/toastStore";

/**
 * 파일 복사·잘라내기 결과를 알린다.
 * 시스템 클립보드 쓰기에 실패하면 앱 안에서만 붙여넣을 수 있으므로 성공으로만 알리지 않는다.
 */
export const showClipboardResultToast = (
  count: number,
  operation: "copy" | "cut",
  wroteSystemClipboard: boolean
) => {
  const action = operation === "copy" ? "복사됨" : "잘라내기됨";
  const message = `${count}개 항목 ${action}`;

  if (wroteSystemClipboard) {
    showTransientToast(message);
    return;
  }

  showTransientToast(`${message} (앱 안에서만). 시스템 클립보드에는 쓰지 못했습니다.`, {
    tone: "error",
    durationMs: 4000,
  });
};
