// 주소 표시줄 자리에서 경로를 직접 입력받는다. 열 수 있는 폴더일 때만 이동하고, 아니면 입력을 남긴다.
import React, { useEffect, useRef, useState } from "react";
import { useFileSystem } from "../../hooks/useFileSystem";
import { showTransientToast } from "../../store/toastStore";
import { parseTypedPath } from "../../utils/goToPath";

interface PathInputProps {
  initialPath: string;
  onNavigate: (path: string) => void;
  /** restoreFocus는 키보드로 끝냈을 때 true다. 다른 곳을 눌러 닫힐 때는 포커스를 빼앗지 않는다. */
  onClose: (restoreFocus: boolean) => void;
}

export const PathInput: React.FC<PathInputProps> = ({ initialPath, onNavigate, onClose }) => {
  const [value, setValue] = useState(initialPath);
  const inputRef = useRef<HTMLInputElement>(null);
  const { getHomeDir, resolvePath, listDirectory } = useFileSystem();

  useEffect(() => {
    // Command Palette에서 열면 닫히는 대화상자가 포커스를 되돌리므로 그 뒤에 가져온다.
    const timer = window.setTimeout(() => inputRef.current?.select(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const showError = (message: string) =>
    showTransientToast(message, { tone: "error", durationMs: 2500 });

  const submit = async () => {
    const path = parseTypedPath(value, await getHomeDir());
    if (!path) {
      showError("/ 또는 ~로 시작하는 경로를 입력하세요.");
      return;
    }

    try {
      // 이동하기 전에 읽어 보아, 오타가 있으면 현재 폴더와 입력을 그대로 둔다.
      await listDirectory(await resolvePath(path).catch(() => path), false);
    } catch (error) {
      console.error("Failed to open typed path:", error);
      showError("폴더를 열 수 없습니다. 경로를 확인하세요.");
      return;
    }

    onNavigate(path);
    onClose(true);
  };

  return (
    <input
      ref={inputRef}
      autoFocus
      // 전역 단축키가 이 입력창의 키를 가로채지 않게 하는 표시다.
      data-path-input=""
      aria-label="경로 입력"
      className="min-w-0 flex-1 rounded border border-accent-color bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-primary outline-none"
      value={value}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onClose(false)}
      onKeyDown={(event) => {
        event.stopPropagation();
        // 한글 조합을 확정하는 Enter는 이동으로 보지 않는다.
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          void submit();
        } else if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          onClose(true);
        }
      }}
    />
  );
};
