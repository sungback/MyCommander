import { vi, describe, it, expect, beforeEach } from 'vitest';
import { calculatePanelDirectories } from './calculatePanelDirectories';
import { createKeyboardHandler } from './keyboardShortcuts';
import type { KeyboardHandlerDependencies } from './keyboardShortcuts';
import type { PanelState } from '../types/file';
import { useTransferSpaceWarningStore } from '../store/transferSpaceWarningStore';

// ── hoisted mocks ────────────────────────────────────────────────────────────
const mockPanelStoreGetState = vi.hoisted(() => vi.fn());
const mockClipboardStoreGetState = vi.hoisted(() => vi.fn());
const mockDialogStoreGetState = vi.hoisted(() => vi.fn());
const mockListen = vi.hoisted(() =>
  vi.fn().mockResolvedValue(() => undefined)
);

vi.mock('@tauri-apps/api/event', () => ({
  listen: mockListen,
}));

vi.mock('../store/panelStore', () => ({
  usePanelStore: { getState: mockPanelStoreGetState },
}));
vi.mock('../store/clipboardStore', () => ({
  useClipboardStore: { getState: mockClipboardStoreGetState },
}));
vi.mock('../store/dialogStore', () => ({
  useDialogStore: { getState: mockDialogStoreGetState },
}));
vi.mock('./useAppCommands', async () => ({
  showTransientStatusMessage: vi.fn(),
  isMacPlatform: vi.fn().mockReturnValue(false),
}));
vi.mock('../store/favoriteStore', () => ({
  useFavoriteStore: { getState: vi.fn().mockReturnValue({}) },
}));

// ── helpers ──────────────────────────────────────────────────────────────────
const makeEvent = (key: string, opts: Partial<KeyboardEventInit> = {}): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, ...opts });
  vi.spyOn(e, 'preventDefault');
  return e;
};

const makeDeps = (overrides: Partial<KeyboardHandlerDependencies> = {}): KeyboardHandlerDependencies => ({
  isMac: false,
  closeApp: vi.fn().mockResolvedValue(undefined),
  copyCurrentPath: vi.fn(),
  copyToClipboard: vi.fn().mockResolvedValue(undefined),
  cutToClipboard: vi.fn().mockResolvedValue(undefined),
  normalizeSelectionToNfc: vi.fn().mockResolvedValue(undefined),
  openCopy: vi.fn(),
  openDelete: vi.fn(),
  openPermanentDelete: vi.fn(),
  openDialog: null,
  openEditor: vi.fn().mockResolvedValue(undefined),
  openMkdir: vi.fn(),
  openMove: vi.fn(),
  openNewFile: vi.fn(),
  openPreview: vi.fn(),
  openRename: vi.fn(),
  openSearch: vi.fn(),
  openSync: vi.fn(),
  openCommandPalette: vi.fn(),
  openWildcardSelect: vi.fn(),
  invertSelection: vi.fn(),
  runSelectionCommand: vi.fn().mockResolvedValue(undefined),
  openInfoDialog: vi.fn(),
  pasteFromClipboard: vi.fn(),
  undoLastFileOperation: vi.fn().mockResolvedValue(undefined),
  swapPanels: vi.fn(),
  syncOtherPanelToCurrentPath: vi.fn(),
  cancelDirSizeScan: vi.fn().mockResolvedValue(undefined),
  setEntrySizeStatus: vi.fn(),
  setPanelViewMode: vi.fn(),
  goBack: vi.fn(),
  goForward: vi.fn(),
  scanDirSize: vi.fn().mockResolvedValue({
    size: 0,
    isPartial: false,
    scannedEntries: 0,
    errorCount: 0,
  }),
  updateEntrySize: vi.fn(),
  updateEntrySizeEstimate: vi.fn(),
  updateEntrySizeProgress: vi.fn(),
  ...overrides,
});

const makePanel = (files: PanelState['files'] = []): PanelState => ({
  id: 'left',
  tabs: [],
  activeTabId: '',
  currentPath: '/home',
  files,
  cursorIndex: 0,
  selectedItems: new Set<string>(),
  history: ['/home'],
  historyIndex: 0,
  sortField: 'name',
  sortDirection: 'asc',
  lastUpdated: 0,
  pendingCursorName: null,
});

// ── beforeEach ───────────────────────────────────────────────────────────────
beforeEach(() => {
  vi.clearAllMocks();
  mockPanelStoreGetState.mockReturnValue({
    activePanel: 'left',
    leftPanel: makePanel(),
    rightPanel: makePanel(),
  });
  mockClipboardStoreGetState.mockReturnValue({ clipboard: null, clearClipboard: vi.fn() });
  mockDialogStoreGetState.mockReturnValue({ closeDialog: vi.fn() });
});

// ── calculatePanelDirectories ─────────────────────────────────────────────────
describe('calculatePanelDirectories', () => {
  it('calls scanDirSize for each directory entry (excluding "..")', async () => {
    const scanDirSize = vi.fn().mockResolvedValue({
      size: 100,
      isPartial: false,
      scannedEntries: 1,
      errorCount: 0,
    });
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: 'docs', path: '/home/docs', kind: 'directory' },
      { name: 'images', path: '/home/images', kind: 'directory' },
    ]);

    await calculatePanelDirectories({
      cancelDirSizeScan,
      panelId: 'left',
      panel,
      scanDirSize,
      updateEntrySize,
    });

    expect(scanDirSize).toHaveBeenCalledTimes(2);
    expect(scanDirSize).toHaveBeenCalledWith('/home/docs', expect.any(String));
    expect(scanDirSize).toHaveBeenCalledWith('/home/images', expect.any(String));
  });

  it('calls updateEntrySize with resolved size', async () => {
    const scanDirSize = vi.fn().mockResolvedValue({
      size: 512,
      isPartial: false,
      scannedEntries: 1,
      errorCount: 0,
    });
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: 'docs', path: '/home/docs', kind: 'directory' },
    ]);

    await calculatePanelDirectories({
      cancelDirSizeScan,
      panelId: 'left',
      panel,
      scanDirSize,
      updateEntrySize,
    });

    expect(updateEntrySize).toHaveBeenCalledWith('left', '/home/docs', 512, undefined, 'exact');
  });

  it('marks directory entries as calculating before exact size work', async () => {
    const scanDirSize = vi.fn().mockResolvedValue({
      size: 512,
      isPartial: false,
      scannedEntries: 1,
      errorCount: 0,
    });
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const setEntrySizeStatus = vi.fn();
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: 'docs', path: '/home/docs', kind: 'directory' },
    ]);

    await calculatePanelDirectories({
      cancelDirSizeScan,
      panelId: 'left',
      panel,
      scanDirSize,
      setEntrySizeStatus,
      updateEntrySize,
    });

    expect(setEntrySizeStatus).toHaveBeenCalledWith(
      'left',
      '/home/docs',
      'calculating'
    );
  });

  it('skips non-directory entries (kind === "file")', async () => {
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const scanDirSize = vi.fn().mockResolvedValue({
      size: 0,
      isPartial: false,
      scannedEntries: 0,
      errorCount: 0,
    });
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: 'readme.txt', path: '/home/readme.txt', kind: 'file' },
      { name: 'script.sh', path: '/home/script.sh', kind: 'file' },
    ]);

    await calculatePanelDirectories({
      cancelDirSizeScan,
      panelId: 'left',
      panel,
      scanDirSize,
      updateEntrySize,
    });

    expect(scanDirSize).not.toHaveBeenCalled();
    expect(updateEntrySize).not.toHaveBeenCalled();
  });

  it('skips ".." entries (kind === "directory", name === "..")', async () => {
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const scanDirSize = vi.fn().mockResolvedValue({
      size: 0,
      isPartial: false,
      scannedEntries: 0,
      errorCount: 0,
    });
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: '..', path: '/home', kind: 'directory' },
    ]);

    await calculatePanelDirectories({
      cancelDirSizeScan,
      panelId: 'left',
      panel,
      scanDirSize,
      updateEntrySize,
    });

    expect(scanDirSize).not.toHaveBeenCalled();
    expect(updateEntrySize).not.toHaveBeenCalled();
  });

  it('catches error from scanDirSize without rethrowing — updateEntrySize not called for that entry', async () => {
    const cancelDirSizeScan = vi.fn().mockResolvedValue(undefined);
    const scanDirSize = vi.fn().mockRejectedValue(new Error('permission denied'));
    const updateEntrySize = vi.fn();
    const panel = makePanel([
      { name: 'secret', path: '/home/secret', kind: 'directory' },
    ]);

    await expect(
      calculatePanelDirectories({
        cancelDirSizeScan,
        panelId: 'left',
        panel,
        scanDirSize,
        updateEntrySize,
      })
    ).resolves.toEqual({ total: 1, completed: 0, failed: 1 });

    expect(updateEntrySize).not.toHaveBeenCalled();
  });
});

// ── createKeyboardHandler ─────────────────────────────────────────────────────
describe('createKeyboardHandler', () => {
  it('공간 부족 경고가 열려 있으면 패널 단축키를 실행하지 않는다', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    useTransferSpaceWarningStore.setState({
      pending: {
        shortage: { isMove: false, requiredBytes: 2, availableBytes: 1, complete: true },
        resolve: vi.fn(),
      },
    });
    try {
      handler(makeEvent('F5'));
      handler(makeEvent('F8'));
      expect(deps.openCopy).not.toHaveBeenCalled();
      expect(deps.openDelete).not.toHaveBeenCalled();
    } finally {
      useTransferSpaceWarningStore.setState({ pending: null });
    }
  });

  it('Mac Cmd+Q → calls deps.closeApp()', () => {
    const deps = makeDeps({ isMac: true });
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('q', { metaKey: true, code: 'KeyQ' }));
    expect(deps.closeApp).toHaveBeenCalledTimes(1);
  });

  it('non-Mac Alt+F4 → calls deps.closeApp()', () => {
    const deps = makeDeps({ isMac: false });
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F4', { altKey: true }));
    expect(deps.closeApp).toHaveBeenCalledTimes(1);
  });

  it('F2 → calls deps.openRename()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    const event = makeEvent('F2');
    handler(event);
    expect(deps.openRename).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('Ctrl/Cmd+F2 (상세 보기)와 Shift/Alt+F2는 이름 바꾸기를 열지 않는다', () => {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
      const deps = makeDeps();
      createKeyboardHandler(deps)(makeEvent('F2', modifier));
      expect(deps.openRename).not.toHaveBeenCalled();
    }
  });

  it('Ctrl/Cmd+F1·F2 → 활성 패널을 간단/상세 보기로 바꾼다', () => {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const deps = makeDeps();
      const handler = createKeyboardHandler(deps);
      handler(makeEvent('F1', modifier));
      handler(makeEvent('F2', modifier));
      expect(deps.setPanelViewMode).toHaveBeenNthCalledWith(1, expect.any(String), 'brief');
      expect(deps.setPanelViewMode).toHaveBeenNthCalledWith(2, expect.any(String), 'detailed');
    }
  });

  it('F2 → 입력창에 포커스가 있으면 이름 바꾸기를 열지 않는다', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    try {
      const deps = makeDeps();
      createKeyboardHandler(deps)(makeEvent('F2'));
      expect(deps.openRename).not.toHaveBeenCalled();
    } finally {
      input.remove();
    }
  });

  it('F3 → calls deps.openPreview()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F3'));
    expect(deps.openPreview).toHaveBeenCalledTimes(1);
  });

  it('F5 → calls deps.openCopy()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F5'));
    expect(deps.openCopy).toHaveBeenCalledTimes(1);
  });

  it('F6 → calls deps.openMove()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F6'));
    expect(deps.openMove).toHaveBeenCalledTimes(1);
  });

  it('F7 → calls deps.openMkdir()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F7'));
    expect(deps.openMkdir).toHaveBeenCalledTimes(1);
  });

  it('F8 (not input focused) → calls deps.openDelete()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    // jsdom default activeElement is document.body (tagName BODY), not INPUT
    handler(makeEvent('F8'));
    expect(deps.openDelete).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['F8', false],
    ['F8', true],
    ['Delete', false],
  ])('%s (shift=%s) on a focused input → opens no delete dialog', (key, shiftKey) => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    try {
      handler(makeEvent(key, { shiftKey }));
    } finally {
      input.remove();
    }
    expect(deps.openDelete).not.toHaveBeenCalled();
    expect(deps.openPermanentDelete).not.toHaveBeenCalled();
  });

  it('Shift+F8 → calls deps.openPermanentDelete() only', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('F8', { shiftKey: true }));
    expect(deps.openPermanentDelete).toHaveBeenCalledTimes(1);
    expect(deps.openDelete).not.toHaveBeenCalled();
  });

  it('Ctrl+F → calls deps.openSearch()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('f', { ctrlKey: true, code: 'KeyF' }));
    expect(deps.openSearch).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Shift+P → calls deps.openCommandPalette()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('p', { ctrlKey: true, shiftKey: true, code: 'KeyP' }));
    expect(deps.openCommandPalette).toHaveBeenCalledTimes(1);
  });

  it('Mac Cmd+Shift+P → calls deps.openCommandPalette()', () => {
    const deps = makeDeps({ isMac: true });
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('p', { metaKey: true, shiftKey: true, code: 'KeyP' }));
    expect(deps.openCommandPalette).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+C → calls deps.copyToClipboard()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('c', { ctrlKey: true, code: 'KeyC' }));
    expect(deps.copyToClipboard).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Z → calls deps.undoLastFileOperation()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('z', { ctrlKey: true, code: 'KeyZ' }));
    expect(deps.undoLastFileOperation).toHaveBeenCalledTimes(1);
  });

  it('Cmd+Z in a text field → does not undo file operations', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    handler(makeEvent('z', { metaKey: true, code: 'KeyZ' }));
    input.remove();
    expect(deps.undoLastFileOperation).not.toHaveBeenCalled();
  });

  it('Ctrl+V → calls deps.pasteFromClipboard()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('v', { ctrlKey: true, code: 'KeyV' }));
    expect(deps.pasteFromClipboard).toHaveBeenCalledTimes(1);
  });

  it('Alt+ArrowLeft → calls deps.goBack with active panel id', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('ArrowLeft', { altKey: true }));
    expect(deps.goBack).toHaveBeenCalledWith('left');
  });

  it('Alt+ArrowRight → calls deps.goForward with active panel id', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('ArrowRight', { altKey: true }));
    expect(deps.goForward).toHaveBeenCalledWith('left');
  });

  it('Escape with clipboard set → calls clearClipboard', () => {
    const mockClearClipboard = vi.fn();
    mockClipboardStoreGetState.mockReturnValue({
      clipboard: { paths: ['/a'], operation: 'copy', sourcePanel: 'left' },
      clearClipboard: mockClearClipboard,
    });

    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('Escape'));

    expect(mockClearClipboard).toHaveBeenCalledTimes(1);
  });

  it('NumpadAdd → calls deps.openWildcardSelect("select")', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('+', { code: 'NumpadAdd' }));
    expect(deps.openWildcardSelect).toHaveBeenCalledWith('select');
  });

  it('NumpadSubtract → calls deps.openWildcardSelect("unselect")', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('-', { code: 'NumpadSubtract' }));
    expect(deps.openWildcardSelect).toHaveBeenCalledWith('unselect');
  });

  it('Alt+NumpadAdd → runs select-same-extension, not wildcard dialog', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('+', { code: 'NumpadAdd', altKey: true }));
    expect(deps.runSelectionCommand).toHaveBeenCalledWith('select-same-extension');
    expect(deps.openWildcardSelect).not.toHaveBeenCalled();
  });

  it('NumpadDivide → runs restore-selection', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('/', { code: 'NumpadDivide' }));
    expect(deps.runSelectionCommand).toHaveBeenCalledWith('restore-selection');
  });

  it('NumpadMultiply → calls deps.invertSelection()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('*', { code: 'NumpadMultiply' }));
    expect(deps.invertSelection).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Shift+S / Cmd+Shift+S → calls deps.openWildcardSelect("select")', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('S', { ctrlKey: true, shiftKey: true, code: 'KeyS' }));
    expect(deps.openWildcardSelect).toHaveBeenCalledWith('select');
  });

  it('Ctrl+Shift+D / Cmd+Shift+D → calls deps.openWildcardSelect("unselect")', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('D', { ctrlKey: true, shiftKey: true, code: 'KeyD' }));
    expect(deps.openWildcardSelect).toHaveBeenCalledWith('unselect');
  });

  describe('Ctrl+I → 정보 대화상자', () => {
    const files = [
      { name: '..', path: '/', kind: 'directory' as const },
      { name: 'a.txt', path: '/home/a.txt', kind: 'file' as const },
      { name: 'b.txt', path: '/home/b.txt', kind: 'file' as const },
    ];
    const setPanel = (selected: string[], cursorIndex: number) => {
      mockPanelStoreGetState.mockReturnValue({
        activePanel: 'left',
        leftPanel: { ...makePanel(files), selectedItems: new Set(selected), cursorIndex },
        rightPanel: makePanel(),
      });
    };
    const press = (deps: KeyboardHandlerDependencies) =>
      createKeyboardHandler(deps)(makeEvent('i', { ctrlKey: true, code: 'KeyI' }));

    it('선택이 없으면 커서 항목을 연다', () => {
      setPanel([], 1);
      const deps = makeDeps();
      press(deps);
      expect(deps.openInfoDialog).toHaveBeenCalledWith({
        panelId: 'left',
        path: '/home/a.txt',
        entry: files[1],
      });
    });

    it('선택이 하나면 커서가 아니라 선택 항목을 연다', () => {
      setPanel(['/home/b.txt'], 1);
      const deps = makeDeps();
      press(deps);
      expect(deps.openInfoDialog).toHaveBeenCalledWith({
        panelId: 'left',
        path: '/home/b.txt',
        entry: files[2],
      });
    });

    it('선택이 둘 이상이면 열지 않고 안내한다', () => {
      setPanel(['/home/a.txt', '/home/b.txt'], 1);
      const deps = makeDeps();
      press(deps);
      expect(deps.openInfoDialog).not.toHaveBeenCalled();
    });

    it('커서가 ..이고 선택이 없으면 열지 않는다', () => {
      setPanel([], 0);
      const deps = makeDeps();
      press(deps);
      expect(deps.openInfoDialog).not.toHaveBeenCalled();
    });
  });

  it('Ctrl+Shift+I / Cmd+Shift+I → calls deps.invertSelection()', () => {
    const deps = makeDeps();
    const handler = createKeyboardHandler(deps);
    handler(makeEvent('I', { ctrlKey: true, shiftKey: true, code: 'KeyI' }));
    expect(deps.invertSelection).toHaveBeenCalledTimes(1);
  });
});
