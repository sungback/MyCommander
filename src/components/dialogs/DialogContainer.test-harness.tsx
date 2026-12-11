import { beforeEach, vi } from 'vitest';
import { useClipboardStore } from '../../store/clipboardStore';
import { useDialogStore } from '../../store/dialogStore';
import { useFileOperationUndoStore } from '../../store/fileOperationUndoStore';
import { usePanelStore } from '../../store/panelStore';

const dialogContainerMocks = vi.hoisted(() => ({
  mockCreateDirectory: vi.fn(),
  mockCreateFile: vi.fn(),
  mockRenameFile: vi.fn(),
  mockScanDirSize: vi.fn(),
  mockCancelDirSizeScan: vi.fn(),
  mockSubmitJob: vi.fn(),
  mockCheckCopyConflicts: vi.fn(),
  mockShowTransientStatusMessage: vi.fn(),
  mockRefreshPanelsForDirectories: vi.fn(),
}));

export const mockCreateDirectory = dialogContainerMocks.mockCreateDirectory;
export const mockCreateFile = dialogContainerMocks.mockCreateFile;
export const mockRenameFile = dialogContainerMocks.mockRenameFile;
export const mockScanDirSize = dialogContainerMocks.mockScanDirSize;
export const mockCancelDirSizeScan = dialogContainerMocks.mockCancelDirSizeScan;
export const mockSubmitJob = dialogContainerMocks.mockSubmitJob;
export const mockCheckCopyConflicts = dialogContainerMocks.mockCheckCopyConflicts;
export const mockShowTransientStatusMessage = dialogContainerMocks.mockShowTransientStatusMessage;
export const mockRefreshPanelsForDirectories = dialogContainerMocks.mockRefreshPanelsForDirectories;

vi.mock('../../hooks/useFileSystem', () => ({
  useFileSystem: () => ({
    createDirectory: dialogContainerMocks.mockCreateDirectory,
    createFile: dialogContainerMocks.mockCreateFile,
    renameFile: dialogContainerMocks.mockRenameFile,
    submitJob: dialogContainerMocks.mockSubmitJob,
    copyFiles: vi.fn(),
    moveFiles: vi.fn(),
    resolvePath: vi.fn(async (path: string) => path),
    getFileAttributes: vi.fn(async () => ({ isDir: true })),
    checkCopyConflicts: dialogContainerMocks.mockCheckCopyConflicts,
    scanDirSize: dialogContainerMocks.mockScanDirSize,
    cancelDirSizeScan: dialogContainerMocks.mockCancelDirSizeScan,
  }),
  getErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : typeof error === 'string' ? error : fallback,
}));

vi.mock('../../store/panelRefresh', () => ({
  refreshPanelsForDirectories: dialogContainerMocks.mockRefreshPanelsForDirectories,
}));

vi.mock('./preview/QuickPreviewDialog', () => ({
  QuickPreviewDialog: () => null,
}));

vi.mock('./SettingsDialog', () => ({
  SettingsDialog: () => null,
}));

vi.mock('./UpdateDialog', () => ({
  UpdateDialog: () => null,
}));

vi.mock('../../hooks/useAppCommands', () => ({
  isMacPlatform: () => false,
  showTransientStatusMessage: dialogContainerMocks.mockShowTransientStatusMessage,
}));

const setSelectedDeleteState = () => {
  usePanelStore.setState((state) => ({
    ...state,
    activePanel: 'left',
    leftPanel: {
      ...state.leftPanel,
      currentPath: '/home/user',
      resolvedPath: '/home/user',
      files: [
        { name: '..', path: '/home', kind: 'directory' },
        { name: 'LargeFolder', path: '/home/user/LargeFolder', kind: 'directory', size: null },
      ],
      selectedItems: new Set<string>(['/home/user/LargeFolder']),
      cursorIndex: 1,
      tabs: state.leftPanel.tabs.map((tab) =>
        tab.id === state.leftPanel.activeTabId
          ? {
              ...tab,
              currentPath: '/home/user',
              resolvedPath: '/home/user',
              files: [
                { name: '..', path: '/home', kind: 'directory' },
                {
                  name: 'LargeFolder',
                  path: '/home/user/LargeFolder',
                  kind: 'directory',
                  size: null,
                },
              ],
              selectedItems: new Set<string>(['/home/user/LargeFolder']),
              cursorIndex: 1,
            }
          : tab
      ),
    },
  }));
};

export const registerDialogContainerTestLifecycle = () => {
  beforeEach(() => {
    useDialogStore.setState(useDialogStore.getInitialState());
    usePanelStore.setState(usePanelStore.getInitialState());
    useFileOperationUndoStore.setState(
      useFileOperationUndoStore.getInitialState()
    );
    useClipboardStore.setState({ clipboard: null });
    setSelectedDeleteState();
    useDialogStore.getState().setOpenDialog('delete');
    dialogContainerMocks.mockCreateDirectory.mockReset();
    dialogContainerMocks.mockCreateFile.mockReset();
    dialogContainerMocks.mockRenameFile.mockReset();
    dialogContainerMocks.mockScanDirSize.mockReset();
    dialogContainerMocks.mockCancelDirSizeScan.mockReset();
    dialogContainerMocks.mockSubmitJob.mockReset();
    dialogContainerMocks.mockCheckCopyConflicts.mockReset();
    dialogContainerMocks.mockShowTransientStatusMessage.mockReset();
    dialogContainerMocks.mockRefreshPanelsForDirectories.mockReset();
    dialogContainerMocks.mockScanDirSize.mockResolvedValue({
      size: 0,
      isPartial: false,
      scannedEntries: 0,
      errorCount: 0,
      inaccessibleCount: 0,
      startedAtMs: 0,
    });
    dialogContainerMocks.mockCancelDirSizeScan.mockResolvedValue(undefined);
    dialogContainerMocks.mockCheckCopyConflicts.mockResolvedValue([]);
    dialogContainerMocks.mockSubmitJob.mockResolvedValue({
      id: 'job-1',
      kind: 'move',
      status: 'queued',
      createdAt: 1,
      updatedAt: 1,
      progress: { current: 0, total: 0, currentFile: '', unit: 'items' },
      error: null,
      result: null,
    });
  });
};
