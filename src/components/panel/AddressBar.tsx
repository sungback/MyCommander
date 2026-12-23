// 패널 상단 주소 표시줄: 뒤로/앞으로, 브레드크럼 이동, Git 상태, 새로고침, 경로 복사, 반대 패널 동기화.
import React from "react";
import { usePanelStore } from "../../store/panelStore";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ChevronRight,
  ClipboardCopy,
  Home,
  RefreshCw,
  TextCursorInput,
} from "lucide-react";
import { clsx } from "clsx";
import { arePathsEquivalent, getBreadcrumbParts } from "../../utils/path";
import { getBreadcrumbDisplayLabel } from "../../utils/pathDisplay";
import { useFileSystem } from "../../hooks/useFileSystem";
import { isMacPlatform, useAppCommands } from "../../hooks/useAppCommands";
import { useGitStatus } from "../../hooks/useGitStatus";
import { useUiStore } from "../../store/uiStore";
import { PathInput } from "./PathInput";
import { getPanelAccessPath } from "../../utils/panelPath";

interface AddressBarProps {
  panelId: "left" | "right";
}

/** 패널 하나의 경로 이동·히스토리 버튼과 브레드크럼을 그리는 주소 표시줄. */
export const AddressBar: React.FC<AddressBarProps> = ({ panelId }) => {
  const currentPanel = usePanelStore((s) => (panelId === "left" ? s.leftPanel : s.rightPanel));
  const otherPanel = usePanelStore((s) => (panelId === "left" ? s.rightPanel : s.leftPanel));
  const currentPath = currentPanel.currentPath;
  const setPath = usePanelStore((s) => s.setPath);
  const goBack = usePanelStore((s) => s.goBack);
  const goForward = usePanelStore((s) => s.goForward);
  const historyIndex = usePanelStore((s) =>
    panelId === "left" ? s.leftPanel.historyIndex : s.rightPanel.historyIndex
  );
  const historyLength = usePanelStore((s) =>
    panelId === "left" ? s.leftPanel.history.length : s.rightPanel.history.length
  );
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < historyLength - 1;
  const refreshPanel = usePanelStore((s) => s.refreshPanel);
  const setActivePanel = usePanelStore((s) => s.setActivePanel);
  const activePanel = usePanelStore((s) => s.activePanel);
  const isActive = activePanel === panelId;
  const { getHomeDir } = useFileSystem();
  const { syncOtherPanelToCurrentPath, copyCurrentPath } = useAppCommands();
  const isMac = isMacPlatform();
  const otherPanelLabel = panelId === "left" ? "right" : "left";
  // 표시 경로(currentPath)가 달라도 실제 접근 경로가 같으면 이미 같은 폴더로 본다.
  const isAlreadySynced = arePathsEquivalent(
    getPanelAccessPath(currentPanel),
    getPanelAccessPath(otherPanel)
  );

  const isEditingPath = useUiStore((s) => s.pathInputPanel === panelId);
  const openPathInput = useUiStore((s) => s.openPathInput);
  const closePathInput = useUiStore((s) => s.closePathInput);

  const startPathInput = () => {
    setActivePanel(panelId);
    openPathInput(panelId);
  };

  const finishPathInput = (restoreFocus: boolean) => {
    closePathInput();
    if (restoreFocus) {
      document
        .querySelector<HTMLElement>(`[role="listbox"][data-panel-id="${panelId}"]`)
        ?.focus({ preventScroll: true });
    }
  };

  const parts = getBreadcrumbParts(currentPath);
  // Git 조회는 표시 경로가 아니라 실제 접근 경로로 해야 symlink·CloudStorage에서도 동작한다.
  const gitAccessPath = getPanelAccessPath(currentPanel);
  const { gitStatus } = useGitStatus(gitAccessPath);

  // 클릭한 패널이 활성 패널이 되도록 먼저 활성화한 뒤 이동한다.
  const handleNavigate = (path: string) => {
    setActivePanel(panelId);
    setPath(panelId, path);
  };

  const handleGoHome = async () => {
    const homeDir = await getHomeDir();
    handleNavigate(homeDir);
  };

  return (
    <div className={clsx(
      "flex h-8 items-center px-2 border-b text-sm transition-colors",
      isActive ? "bg-bg-panel border-accent-color/50" : "bg-bg-secondary border-border-color"
    )}>
      <button
        type="button"
        onClick={() => { setActivePanel(panelId); goBack(panelId); }}
        disabled={!canGoBack}
        className={clsx(
          "flex items-center px-1 rounded transition-colors",
          canGoBack
            ? "text-text-secondary hover:text-text-primary hover:bg-bg-hover cursor-pointer"
            : "text-text-secondary opacity-30 cursor-default"
        )}
        title="뒤로 (Alt+←)"
      >
        <ArrowLeft size={14} />
      </button>
      <button
        type="button"
        onClick={() => { setActivePanel(panelId); goForward(panelId); }}
        disabled={!canGoForward}
        className={clsx(
          "flex items-center px-1 rounded transition-colors mr-1",
          canGoForward
            ? "text-text-secondary hover:text-text-primary hover:bg-bg-hover cursor-pointer"
            : "text-text-secondary opacity-30 cursor-default"
        )}
        title="앞으로 (Alt+→)"
      >
        <ArrowRight size={14} />
      </button>
      <button
        type="button"
        onClick={() => void handleGoHome()}
        className="flex items-center text-text-secondary gap-1 mr-2 px-1 hover:text-text-primary cursor-pointer hover:bg-bg-hover rounded transition-colors"
        title="Go to home directory"
      >
        <Home size={14} />
      </button>
      
      {isEditingPath ? (
        <PathInput
          initialPath={currentPath}
          onNavigate={handleNavigate}
          onClose={finishPathInput}
        />
      ) : (
        <div
          className="flex items-center flex-1 overflow-hidden self-stretch"
          // 경로 조각이 없는 빈 자리를 누르면 직접 입력으로 바꾼다.
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              startPathInput();
            }
          }}
        >
          {parts.map((part, index) => (
            <React.Fragment key={part.path}>
              {index > 0 && <ChevronRight size={14} className="text-text-secondary mx-0.5 shrink-0" />}
              <button
                type="button"
                onClick={() => handleNavigate(part.path)}
                className="hover:bg-bg-hover hover:text-text-primary px-1 rounded cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis transition-colors text-text-secondary"
                title={part.path}
              >
                {getBreadcrumbDisplayLabel(part.path, part.label)}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={startPathInput}
        className="flex items-center text-text-secondary gap-1 ml-2 px-1 hover:text-text-primary cursor-pointer hover:bg-bg-hover rounded transition-colors"
        title={`경로 직접 입력 (${isMac ? "Cmd" : "Ctrl"}+Shift+G)`}
      >
        <TextCursorInput size={14} />
      </button>

      {gitStatus && (
        <div className="flex items-center gap-0.5 ml-2 px-2 rounded text-xs whitespace-nowrap text-text-secondary">
          <span>{gitStatus.branch}</span>
          {gitStatus.modified.length > 0 && (
            <span className="text-yellow-400">●{gitStatus.modified.length}</span>
          )}
          {gitStatus.added.length > 0 && (
            <span className="text-green-400">+{gitStatus.added.length}</span>
          )}
          {gitStatus.deleted.length > 0 && (
            <span className="text-red-400">-{gitStatus.deleted.length}</span>
          )}
          {gitStatus.untracked.length > 0 && (
            <span className="text-gray-400">?{gitStatus.untracked.length}</span>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => refreshPanel(panelId)}
        className="flex items-center text-text-secondary gap-1 ml-2 px-1 hover:text-text-primary cursor-pointer hover:bg-bg-hover rounded transition-colors"
        title="Refresh"
      >
        <RefreshCw size={14} />
      </button>
      <button
        type="button"
        onClick={() => {
          setActivePanel(panelId);
          void copyCurrentPath(panelId);
        }}
        className="flex items-center text-text-secondary gap-1 ml-1 px-1 rounded transition-colors cursor-pointer hover:bg-bg-hover hover:text-text-primary"
        title={`Copy current path (${isMac ? "Cmd" : "Ctrl"}+Shift+C)`}
      >
        <ClipboardCopy size={14} />
      </button>
      <button
        type="button"
        onClick={() => {
          setActivePanel(panelId);
          syncOtherPanelToCurrentPath(panelId);
        }}
        disabled={isAlreadySynced}
        className={clsx(
          "flex items-center text-text-secondary gap-1 ml-1 px-1 rounded transition-colors",
          isAlreadySynced
            ? "cursor-default opacity-40"
            : "cursor-pointer hover:bg-bg-hover hover:text-text-primary"
        )}
        title={
          isAlreadySynced
            ? `The ${otherPanelLabel} panel is already on this folder`
            : `Open this folder in the ${otherPanelLabel} panel (${isMac ? "Cmd" : "Ctrl"}+Shift+M)`
        }
      >
        <ArrowRightLeft size={14} />
      </button>
    </div>
  );
};
