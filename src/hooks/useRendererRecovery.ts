// 잠자기·백그라운드 복귀 후 렌더러가 멈추거나 빈 화면이 되는 문제를 복구한다: 다시 그리기 유도, 창 표시, 필요하면 새로고침.
import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const RENDERER_RECOVERY_CLASS = "renderer-recovery-pulse";
export const RENDERER_RECOVERY_ATTR = "data-renderer-recovery-at";
export const RENDERER_RECOVERY_RELOAD_ATTR = "data-renderer-recovery-reload-at";
// 타이머 간격이 이 값 이상 벌어지면 앱이 중단(절전 등)됐다가 돌아온 것으로 본다.
export const RENDERER_RECOVERY_STALE_MS = 2 * 60 * 1000;
export const RENDERER_RECOVERY_RELOAD_DELAY_MS = 1500;
// 새로고침 반복(무한 루프)을 막기 위해 직전 새로고침으로부터 이 시간 안에는 자동 새로고침하지 않는다.
export const RENDERER_RECOVERY_RELOAD_COOLDOWN_MS = 60 * 1000;
const RENDERER_RECOVERY_CHECK_MS = 30 * 1000;
// 새로고침 후에도 마지막 시각을 알아야 쿨다운이 동작하므로 sessionStorage에 둔다.
const RENDERER_RECOVERY_RELOAD_STORAGE_KEY = "mycommander:renderer-recovery-reload-at";

type RendererReload = () => void;

let rendererReload: RendererReload = () => {
  window.location.reload();
};

// 테스트 전용: 실제 새로고침 대신 호출할 함수를 바꾼다.
export const setRendererRecoveryReloadForTests = (reload?: RendererReload) => {
  rendererReload = reload ?? (() => window.location.reload());
};

const isDocumentVisible = () => document.visibilityState !== "hidden";

// requestAnimationFrame이 없는 환경(테스트 등)에서는 타이머로 대체한다.
const requestFrame = (callback: FrameRequestCallback) => {
  if (typeof window.requestAnimationFrame === "function") {
    return window.requestAnimationFrame(callback);
  }

  return window.setTimeout(() => callback(Date.now()), 16);
};

const cancelFrame = (frameId: number) => {
  if (typeof window.cancelAnimationFrame === "function") {
    window.cancelAnimationFrame(frameId);
    return;
  }

  window.clearTimeout(frameId);
};

// 창과 웹뷰를 다시 show해 네이티브 표면이 숨겨진 채로 남는 경우를 복구한다. 개별 실패는 무시한다.
const restoreNativeSurface = async () => {
  try {
    const appWindow = getCurrentWindow();
    const webview = getCurrentWebview();

    await Promise.allSettled([appWindow.show(), webview.show()]);
  } catch {
    // The Tauri globals are unavailable in browser-only tests and previews.
  }
};

const readLastRendererReloadAt = () => {
  try {
    const stored = window.sessionStorage.getItem(RENDERER_RECOVERY_RELOAD_STORAGE_KEY);
    return stored ? Number(stored) || 0 : 0;
  } catch {
    return 0;
  }
};

const markRendererReloadRequested = (requestedAt: number) => {
  const root = document.getElementById("root");
  root?.setAttribute(RENDERER_RECOVERY_RELOAD_ATTR, String(requestedAt));

  try {
    window.sessionStorage.setItem(
      RENDERER_RECOVERY_RELOAD_STORAGE_KEY,
      String(requestedAt),
    );
  } catch {
    // Session storage can be unavailable in browser-only previews.
  }
};

const canAutoReloadRenderer = (now: number) => {
  const lastReloadAt = readLastRendererReloadAt();
  return now - lastReloadAt >= RENDERER_RECOVERY_RELOAD_COOLDOWN_MS;
};

/** 렌더러를 새로고침한다. 시각을 sessionStorage에 남겨 자동 새로고침 쿨다운에 쓴다. */
export const reloadRendererSurface = () => {
  const requestedAt = Date.now();
  markRendererReloadRequested(requestedAt);

  try {
    rendererReload();
  } catch {
    // The fallback is best-effort; keep the app usable if reload is blocked.
  }
};

/** root에 클래스를 붙였다 떼어 강제로 다시 그리게 한다. root가 없으면 false. */
export const pulseRendererSurface = () => {
  const root = document.getElementById("root");

  if (!root) {
    return false;
  }

  root.setAttribute(RENDERER_RECOVERY_ATTR, String(Date.now()));
  root.classList.remove(RENDERER_RECOVERY_CLASS);
  // 레이아웃을 강제로 읽어 클래스 제거/추가가 한 번에 합쳐지지 않게 한다.
  void root.offsetHeight;
  root.classList.add(RENDERER_RECOVERY_CLASS);

  requestFrame(() => {
    root.classList.remove(RENDERER_RECOVERY_CLASS);
  });

  return true;
};

export const recoverRendererSurface = () => {
  const pulsed = pulseRendererSurface();

  void restoreNativeSurface();

  return pulsed;
};

/** 포커스·표시 복귀 시 렌더러를 복구한다. 오래 멈췄다 돌아온 경우(stale)에만 자동 새로고침도 예약한다. */
export function useRendererRecovery() {
  useEffect(() => {
    let lastTickAt = Date.now();
    let recoveryFrameId: number | undefined;
    let recoveryReloadTimeoutId: number | undefined;
    let unlistenNativeFocus: (() => void) | undefined;
    let pendingStaleRecovery = false;
    let isDisposed = false;

    const scheduleRendererReload = () => {
      if (recoveryReloadTimeoutId !== undefined || !canAutoReloadRenderer(Date.now())) {
        return;
      }

      recoveryReloadTimeoutId = window.setTimeout(() => {
        recoveryReloadTimeoutId = undefined;
        reloadRendererSurface();
      }, RENDERER_RECOVERY_RELOAD_DELAY_MS);
    };

    const scheduleRecovery = ({ allowReload = false } = {}) => {
      if (!isDocumentVisible()) {
        return;
      }

      if (recoveryFrameId !== undefined) {
        if (allowReload) {
          scheduleRendererReload();
        }

        return;
      }

      recoveryFrameId = requestFrame(() => {
        recoveryFrameId = undefined;
        recoverRendererSurface();
      });

      if (allowReload) {
        scheduleRendererReload();
      }
    };

    // 보이지 않는 동안 stale이 감지됐다면(pendingStaleRecovery) 복귀 시점에 새로고침을 허용한다.
    const handleForeground = () => {
      const now = Date.now();
      const wasStale = pendingStaleRecovery || now - lastTickAt >= RENDERER_RECOVERY_STALE_MS;
      pendingStaleRecovery = false;
      lastTickAt = now;
      scheduleRecovery({ allowReload: wasStale });
    };

    const handleVisibilityChange = () => {
      if (isDocumentVisible()) {
        handleForeground();
      }
    };

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastTickAt;
      lastTickAt = now;

      if (elapsed >= RENDERER_RECOVERY_STALE_MS) {
        pendingStaleRecovery = !isDocumentVisible();
        scheduleRecovery({ allowReload: true });
      }
    }, RENDERER_RECOVERY_CHECK_MS);

    window.addEventListener("focus", handleForeground);
    window.addEventListener("pageshow", handleForeground);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    try {
      void getCurrentWindow()
        .onFocusChanged((event) => {
          if (event.payload) {
            handleForeground();
          }
        })
        .then((unlisten) => {
          if (isDisposed) {
            unlisten();
            return;
          }

          unlistenNativeFocus = unlisten;
        })
        .catch(() => {
          // Ignore non-Tauri browser environments.
        });
    } catch {
      // Ignore non-Tauri browser environments.
    }

    return () => {
      isDisposed = true;

      if (recoveryFrameId !== undefined) {
        cancelFrame(recoveryFrameId);
      }

      if (recoveryReloadTimeoutId !== undefined) {
        window.clearTimeout(recoveryReloadTimeoutId);
      }

      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleForeground);
      window.removeEventListener("pageshow", handleForeground);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unlistenNativeFocus?.();
    };
  }, []);
}
