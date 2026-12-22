import React, { useEffect, useState } from "react";
import { usePanelStore } from "../../store/panelStore";
import { useDialogStore } from "../../store/dialogStore";
import { useFileSystem } from "../../hooks/useFileSystem";
import { PanelState } from "../../types/file";
import { formatSize } from "../../utils/format";
import { getPanelAccessPath } from "../../utils/panelPath";
import { isMacPlatform, useAppCommands } from "../../hooks/useAppCommands";
import { BottomActionDefinition, createBottomActionDefinitions } from "./bottomActions";
import { Command, Settings } from "lucide-react";

type PanelId = "left" | "right";

interface PanelStatusProps {
  panelId: PanelId;
  panel: PanelState;
  isActive: boolean;
  availableSpace: number | null | undefined;
}

// ".." 항목은 제외하고 개수를 센다. 선택 항목 중 크기를 모르는 것이 있으면 합계 대신 "Calculating..."을 보인다.
const getPanelSummary = (panel: PanelState) => {
  const visibleEntries = panel.files.filter((entry) => entry.name !== "..");
  const selectedEntries = visibleEntries.filter((entry) =>
    panel.selectedItems.has(entry.path)
  );
  const hasUnknownSelectedSize = selectedEntries.some(
    (entry) => entry.size === undefined || entry.size === null
  );
  const selectedSize = selectedEntries.reduce(
    (total, entry) => total + (entry.size ?? 0),
    0
  );

  if (selectedEntries.length > 0) {
    const sizeText = hasUnknownSelectedSize
      ? "Calculating..."
      : formatSize(selectedSize);

    return `${selectedEntries.length} of ${visibleEntries.length} selected (${sizeText})`;
  }

  return `${visibleEntries.length} items`;
};

// undefined = 아직 조회 중, null = 조회 실패/알 수 없음
const getAvailableSpaceText = (availableSpace: number | null | undefined) => {
  if (availableSpace === undefined) {
    return "Loading...";
  }

  if (availableSpace === null) {
    return "Unknown available";
  }

  return `${formatSize(availableSpace, { base: 1000 })} available`;
};

const PanelStatus: React.FC<PanelStatusProps> = ({
  panelId,
  panel,
  isActive,
  availableSpace,
}) => (
  <div
    className={`flex-1 min-w-0 px-4 ${isActive ? "text-text-primary" : "text-text-secondary"
      }`}
  >
    <span className="mr-2 uppercase">{panelId}</span>
    <span>
      {getPanelSummary(panel)}, {getAvailableSpaceText(availableSpace)}
    </span>
  </div>
);

interface OperationButtonConfig {
  keyLabel: string;
  title: string;
  icon: React.ReactNode;
  onClick: () => void | Promise<void>;
}

const OperationButton: React.FC<OperationButtonConfig> = ({
  keyLabel,
  title,
  icon,
  onClick,
}) => (
  <button
    type="button"
    onClick={() => void onClick()}
    className="flex min-w-[118px] items-center gap-2 rounded-md border border-border-color bg-bg-panel px-3 py-2 text-left text-text-primary transition-colors hover:bg-bg-hover"
  >
    <span className="shrink-0 text-accent-color">{icon}</span>
    <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
      <span className="truncate text-sm">{title}</span>
      <span className="shrink-0 font-mono text-[11px] text-text-secondary">{keyLabel}</span>
    </span>
  </button>
);

/** 패널별 항목 수·여유 공간, 명령줄 입력, 하단 기능 버튼을 보여주는 하단 바. */
export const StatusBar: React.FC = () => {
  const activePanelId = usePanelStore((s) => s.activePanel);
  const leftPanel = usePanelStore((s) => s.leftPanel);
  const rightPanel = usePanelStore((s) => s.rightPanel);
  const setOpenDialog = useDialogStore((s) => s.setOpenDialog);
  const { getAvailableSpace } = useFileSystem();
  const appCommands = useAppCommands();
  const [commandValue, setCommandValue] = useState("");
  const [availableSpace, setAvailableSpace] = useState<{
    left: number | null | undefined;
    right: number | null | undefined;
  }>({
    left: undefined,
    right: undefined,
  });
  const isMac = isMacPlatform();
  const activePanel = activePanelId === "left" ? leftPanel : rightPanel;
  const operations: OperationButtonConfig[] = createBottomActionDefinitions(isMac).map(
    (action: BottomActionDefinition) => ({
      keyLabel: action.keyLabel,
      title: action.title,
      icon: <action.icon size={15} />,
      onClick: appCommands[action.command],
    })
  );

  // 패널 객체 전체를 의존성에 넣으면 커서만 움직여도 다시 조회하므로 필요한 경로만 꺼낸다.
  const leftAccessPath = getPanelAccessPath(leftPanel);
  const rightAccessPath = getPanelAccessPath(rightPanel);

  // 경로가 바뀌거나 파일 수가 변하면 여유 공간을 다시 조회한다.
  // cancelled로 늦게 도착한 이전 경로의 응답이 최신 값을 덮어쓰지 않게 한다.
  useEffect(() => {
    let cancelled = false;

    setAvailableSpace((current) => ({ ...current, left: undefined }));

    void getAvailableSpace(leftAccessPath).then((space) => {
      if (!cancelled) {
        setAvailableSpace((current) => ({ ...current, left: space }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [getAvailableSpace, leftAccessPath, leftPanel.files.length]);

  useEffect(() => {
    let cancelled = false;

    setAvailableSpace((current) => ({ ...current, right: undefined }));

    void getAvailableSpace(rightAccessPath).then((space) => {
      if (!cancelled) {
        setAvailableSpace((current) => ({ ...current, right: space }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [getAvailableSpace, rightAccessPath, rightPanel.files.length]);

  return (
    <div className="w-full shrink-0 border-t border-border-color bg-bg-secondary">
      <div className="flex h-8 items-center text-xs font-mono">
        <PanelStatus
          panelId="left"
          panel={leftPanel}
          isActive={activePanelId === "left"}
          availableSpace={availableSpace.left}
        />
        <div className="h-full w-px bg-border-color" />
        <PanelStatus
          panelId="right"
          panel={rightPanel}
          isActive={activePanelId === "right"}
          availableSpace={availableSpace.right}
        />
      </div>
      <div className="border-t border-border-color/80 px-2 py-2">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const nextCommand = commandValue.trim();
            if (!nextCommand) {
              return;
            }

            // 명령은 활성 패널의 폴더에서 실행된다
            void appCommands.runCommandInCurrentPath(nextCommand, activePanelId);
            setCommandValue("");
          }}
        >
          <label
            htmlFor="command-line-input"
            className="shrink-0 font-mono text-xs uppercase text-text-secondary"
          >
            Cmd
          </label>
          <div className="min-w-0 shrink-0 rounded-md border border-border-color bg-bg-panel px-2 py-1 font-mono text-[11px] text-text-secondary">
            {activePanel.currentPath}
          </div>
          <input
            id="command-line-input"
            type="text"
            value={commandValue}
            onChange={(event) => setCommandValue(event.target.value)}
            placeholder={
              isMac
                ? "Run command in Terminal for the current folder"
                : "Run command in Command Prompt for the current folder"
            }
            className="min-w-0 flex-1 rounded-md border border-border-color bg-bg-panel px-3 py-2 font-mono text-sm text-text-primary outline-none transition-colors focus:border-accent-color"
            autoComplete="off"
            spellCheck={false}
          />
        </form>
      </div>
      <div className="border-t border-border-color/80 px-2 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {operations.map((operation) => (
            <OperationButton key={operation.keyLabel} {...operation} />
          ))}
          <button
            type="button"
            onClick={() => setOpenDialog("commandPalette")}
            className="flex items-center gap-2 rounded-md border border-border-color bg-bg-panel px-3 py-2 text-sm text-text-primary transition-colors hover:bg-bg-hover"
            title="Command Palette"
            aria-label="Command Palette"
          >
            <Command size={15} className="text-accent-color" />
            <span>명령</span>
            <span className="font-mono text-[11px] text-text-secondary">
              {isMac ? "Cmd+Shift+P" : "Ctrl+Shift+P"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setOpenDialog("settings")}
            className="flex items-center gap-2 rounded-md border border-border-color bg-bg-panel px-3 py-2 text-sm text-text-primary transition-colors hover:bg-bg-hover"
            title="설정"
            aria-label="설정"
          >
            <Settings size={15} className="text-accent-color" />
            <span>설정</span>
          </button>
        </div>
      </div>
    </div>
  );
};
