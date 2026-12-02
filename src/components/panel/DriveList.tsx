// 패널 상단의 드라이브·볼륨 바: 볼륨 이동, 여유 공간 표시, 추출(eject).
import React from "react";
import { usePanelStore } from "../../store/panelStore";
import { HardDrive } from "lucide-react";
import { clsx } from "clsx";
import {
  getErrorMessage,
  useFileSystem,
  type DriveInfo,
} from "../../hooks/useFileSystem";
import { formatSize } from "../../utils/format";
import { coalescePanelPath } from "../../utils/path";
import { MAC_ROOT_DISPLAY_NAME } from "../../utils/pathDisplay";
import { notifyDrivesChanged, onDrivesChanged } from "./driveEvents";

interface DriveListProps {
  panelId: "left" | "right";
}

const getDriveSpaceText = (drive: DriveInfo) => {
  if (drive.availableSpace === undefined || drive.availableSpace === null) {
    return null;
  }

  return `${formatSize(drive.availableSpace, { base: 1000 })} free`;
};

// 'C:' 또는 'C:\\' 형태의 Windows 드라이브 루트 판별.
const isWindowsDriveRoot = (mountPoint: string) => /^[A-Z]:[\\/]?$/i.test(mountPoint);

// 마운트 지점이 짧은 경우(예: 'C:\\')는 이름 대신 대괄호 표기를 쓴다. macOS 루트('/')는 볼륨 이름을 우선한다.
const getDriveLabel = (drive: DriveInfo) => {
  if (drive.mount_point === "/") {
    return drive.name || MAC_ROOT_DISPLAY_NAME;
  }

  return drive.mount_point.length < 4 ? `[${drive.mount_point}]` : drive.name;
};

// 현재 경로가 해당 마운트 안에 있는지 판정한다. 루트('/')는 모든 경로를 포함하므로 정확히 '/'일 때만 일치로 본다.
const isSameOrNestedMount = (currentPath: string, mountPoint: string) => {
  if (mountPoint === "/") {
    return currentPath === "/";
  }

  if (isWindowsDriveRoot(mountPoint)) {
    return currentPath
      .toUpperCase()
      .startsWith(mountPoint.slice(0, 2).toUpperCase());
  }

  const normalizedCurrent = currentPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalizedMount = mountPoint.replace(/\\/g, "/").replace(/\/+$/, "");

  return (
    normalizedCurrent === normalizedMount ||
    normalizedCurrent.startsWith(`${normalizedMount}/`)
  );
};

/** 연결된 드라이브 목록을 보여 주고 클릭하면 해당 패널을 그 볼륨으로 이동한다. */
export const DriveList: React.FC<DriveListProps> = ({ panelId }) => {
  const currentPath = usePanelStore((s) =>
    panelId === "left" ? s.leftPanel.currentPath : s.rightPanel.currentPath
  );
  const setPath = usePanelStore((s) => s.setPath);
  const fs = useFileSystem();

  const [drives, setDrives] = React.useState<DriveInfo[]>([]);

  const refreshDrives = React.useCallback(() => {
    fs.getDrives().then(setDrives).catch(console.error);
  }, [fs]);

  React.useEffect(() => {
    refreshDrives();
    // 외부에서 마운트·언마운트된 볼륨을 반영하기 위해 창 포커스 때도 다시 읽는다.
    window.addEventListener("focus", refreshDrives);
    const unsubscribe = onDrivesChanged(refreshDrives);
    return () => {
      window.removeEventListener("focus", refreshDrives);
      unsubscribe();
    };
  }, [refreshDrives]);

  const handleEject = async (drive: DriveInfo) => {
    try {
      await fs.ejectDrive(drive.mount_point);
    } catch (error) {
      console.error(`Failed to eject ${drive.mount_point}:`, error);
      window.alert(getErrorMessage(error, `${drive.name}을(를) 추출하지 못했습니다.`));
      return;
    }

    // 추출한 볼륨 안을 보던 패널은 더 이상 열 수 없으므로 홈 폴더로 옮긴다.
    const state = usePanelStore.getState();
    const insideDrive = (panel: typeof state.leftPanel) =>
      isSameOrNestedMount(panel.currentPath, drive.mount_point) ||
      isSameOrNestedMount(
        coalescePanelPath(panel.resolvedPath, panel.currentPath),
        drive.mount_point
      );
    const affectedPanels = (["left", "right"] as const).filter((id) =>
      insideDrive(id === "left" ? state.leftPanel : state.rightPanel)
    );
    if (affectedPanels.length > 0) {
      const homeDir = await fs.getHomeDir();
      affectedPanels.forEach((id) => state.setPath(id, homeDir));
    }

    notifyDrivesChanged();
  };

  return (
    <div className="flex bg-bg-secondary border-b border-border-color h-8 items-center px-2 gap-1 shrink-0 overflow-x-auto text-xs font-mono">
      {drives.map((drive) => {
        const spaceText = getDriveSpaceText(drive);
        return (
          <div key={drive.mount_point} className="flex items-center shrink-0">
            <button
              onClick={() => setPath(panelId, drive.mount_point)}
              className={clsx(
                "flex items-center gap-1.5 px-2 py-1 rounded hover:bg-bg-hover transition-colors focus:outline-none focus:ring-1 focus:ring-accent-color",
                isSameOrNestedMount(currentPath, drive.mount_point)
                  ? "text-text-primary bg-bg-hover"
                  : "text-text-secondary"
              )}
              title={`${drive.name} (${drive.type})${spaceText ? ` - ${spaceText}` : ""}`}
            >
              <HardDrive size={14} />
              <span className="font-bold whitespace-nowrap">
                {getDriveLabel(drive)}
              </span>
              {spaceText ? (
                <span className="whitespace-nowrap text-[10px] font-normal text-text-secondary/80">
                  {spaceText}
                </span>
              ) : null}
            </button>
            {drive.isEjectable ? (
              <button
                onClick={() => void handleEject(drive)}
                aria-label={`${drive.name} 추출`}
                title={`${drive.name} 추출`}
                className="px-1 py-1 rounded text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors focus:outline-none focus:ring-1 focus:ring-accent-color"
              >
                ⏏
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};
