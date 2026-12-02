// 드라이브·셸 실행·네이티브 메뉴 등 시스템 관련 Tauri 명령 클라이언트(IPC 인자는 Rust 쪽 필드 이름으로 변환).
import { invoke } from "@tauri-apps/api/core";
import { ViewMode } from "../../types/file";
import { ThemePreference } from "../../types/theme";

export interface DriveInfo {
  mount_point: string;
  name: string;
  type: string;
  icon: string;
  isEjectable: boolean;
  availableSpace?: number | null;
}

export interface ShowContextMenuRequest {
  x: number;
  y: number;
  hasTargetItem: boolean;
  canRename: boolean;
  canNormalizeFilename: boolean;
  canCalculateSize: boolean;
  isCalculatingSize: boolean;
  canCreateZip: boolean;
  canExtractZip: boolean;
}

export const systemCommands = {
  // 실패 시 예외 대신 빈 목록/기본값/null을 돌려주는 조회 명령들(getDrives, getHomeDir, getAvailableSpace).
  getDrives: async (): Promise<DriveInfo[]> => {
    try {
      return await invoke<DriveInfo[]>("get_drives");
    } catch (e) {
      console.error("Failed to get drives:", e);
      return [];
    }
  },

  ejectDrive: async (mountPoint: string): Promise<void> => {
    await invoke("eject_drive", { mount_point: mountPoint });
  },

  getHomeDir: async (): Promise<string> => {
    try {
      return await invoke<string>("get_home_dir");
    } catch (e) {
      console.error("Failed to get home dir:", e);
      return "/";
    }
  },

  resolvePath: async (path: string): Promise<string> => {
    return await invoke<string>("resolve_path", { path });
  },

  getAvailableSpace: async (path: string): Promise<number | null> => {
    try {
      return await invoke<number>("get_available_space", { path });
    } catch (e) {
      console.error("Failed to get available space:", e);
      return null;
    }
  },

  openInTerminal: async (path: string): Promise<void> => {
    await invoke("open_in_terminal", { path });
  },

  // path는 명령을 실행할 작업 폴더다(접근 경로를 넘긴다).
  runShellCommand: async (path: string, command: string): Promise<void> => {
    await invoke("run_shell_command", { path, command });
  },

  openInEditor: async (path: string): Promise<void> => {
    await invoke("open_in_editor", { path });
  },

  openFile: async (path: string): Promise<void> => {
    await invoke("open_file", { path });
  },

  quitApp: async (): Promise<void> => {
    await invoke("quit_app");
  },

  // portable 자산 URL은 있을 때만 보낸다.
  applySelfUpdate: async (assetUrl: string, portableAssetUrl?: string): Promise<void> => {
    await invoke("apply_self_update", {
      asset_url: assetUrl,
      ...(portableAssetUrl ? { portable_asset_url: portableAssetUrl } : {}),
    });
  },

  // 앱 내부 클립보드와 별개로 OS 파일 클립보드에도 기록한다.
  writeFilesToPasteboard: async (
    paths: string[],
    operation: "copy" | "cut"
  ): Promise<void> => {
    await invoke("write_files_to_pasteboard", { paths, operation });
  },

  // 아래 set*MenuSelection 계열은 앱 상태를 네이티브 메뉴의 체크 표시에 반영한다.
  setShowHiddenMenuChecked: async (checked: boolean): Promise<void> => {
    await invoke("set_show_hidden_menu_checked", { checked });
  },

  setThemeMenuSelection: async (theme: ThemePreference): Promise<void> => {
    await invoke("set_theme_menu_selection", { theme });
  },

  setViewModeMenuSelection: async (
    leftMode: ViewMode,
    rightMode: ViewMode
  ): Promise<void> => {
    await invoke("set_view_mode_menu_selection", { leftMode, rightMode });
  },

  // 메뉴 항목의 활성/비활성 여부는 프런트엔드가 계산해 넘기고 네이티브 메뉴가 그대로 표시한다.
  showContextMenu: async (request: ShowContextMenuRequest): Promise<void> => {
    await invoke("show_context_menu", {
      request: {
        x: request.x,
        y: request.y,
        has_target_item: request.hasTargetItem,
        can_rename: request.canRename,
        can_normalize_filename: request.canNormalizeFilename,
        can_calculate_size: request.canCalculateSize,
        is_calculating_size: request.isCalculatingSize,
        can_create_zip: request.canCreateZip,
        can_extract_zip: request.canExtractZip,
      },
    });
  },
};
