import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { useDialogStore } from "../../store/dialogStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUpdateStore } from "../../store/updateStore";
import { CheckCircle2, Loader2, RefreshCw, Settings } from "lucide-react";
import {
  buildFontFamilyStack,
  DEFAULT_FONT_FAMILY,
} from "../../constants/fontOptions";

// 창 크기 프리셋 (너비x높이, 논리 픽셀)
const WINDOW_PRESETS = [
  "800x600",
  "1024x768",
  "1280x800",
  "1440x900",
  "1920x1080"
];

/** 글자 크기·글꼴·패널 비율·창 크기와 업데이트 확인을 다루는 설정 다이얼로그. */
export const SettingsDialog: React.FC = () => {
  const { openDialog, closeDialog } = useDialogStore();
  const settings = useSettingsStore();

  const [fontSize, setFontSize] = useState(settings.fontSize.toString());
  const [fontFamily, setFontFamily] = useState(settings.fontFamily);
  const [panelLeftRatio, setPanelLeftRatio] = useState(settings.panelLeftRatio.toString());
  const [selectedPreset, setSelectedPreset] = useState("");

  const isOpen = openDialog === "settings";

  // 입력은 문자열 초안으로 들고 있다가 저장 때만 store에 반영하므로, 열 때마다 저장값으로 되돌린다
  useEffect(() => {
    if (isOpen) {
      setFontSize(settings.fontSize.toString());
      setFontFamily(settings.fontFamily);
      setPanelLeftRatio(settings.panelLeftRatio.toString());
      setSelectedPreset(""); // reset preset selection on open
    }
  }, [isOpen, settings]);

  const handleSave = async () => {
    const parsedFontSize = parseInt(fontSize, 10);
    const parsedRatio = parseInt(panelLeftRatio, 10);

    // 범위를 벗어난 값은 조용히 무시하고 기존 설정을 유지한다
    if (!isNaN(parsedFontSize) && parsedFontSize >= 10 && parsedFontSize <= 40) {
      settings.setFontSize(parsedFontSize);
    }

    // 빈 값은 기본 글꼴을 뜻한다
    settings.setFontFamily(fontFamily);
    
    if (!isNaN(parsedRatio) && parsedRatio >= 10 && parsedRatio <= 90) {
      settings.setPanelLeftRatio(parsedRatio);
    }

    if (selectedPreset) {
      const [w, h] = selectedPreset.split("x").map(Number);
      if (w && h) {
        try {
          await getCurrentWindow().setSize(new LogicalSize(w, h));
        } catch (e) {
          console.error("Failed to set window size", e);
        }
      }
    }

    closeDialog();
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && closeDialog()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg-panel border border-border-color rounded shadow-xl w-[420px] z-50 p-5 focus:outline-none text-text-primary">
          <div className="flex items-center gap-2 border-b border-border-color pb-3 mb-5">
            <Settings size={18} className="text-accent-color" />
            <Dialog.Title className="text-lg font-bold">설정</Dialog.Title>
          </div>

          <div className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="settings-font-size" className="block text-sm font-medium">글자 크기 (px)</label>
              <div className="flex items-center gap-2">
                <input
                  id="settings-font-size"
                  type="number"
                  min="10"
                  max="40"
                  value={fontSize}
                  onChange={(e) => setFontSize(e.target.value)}
                  className="w-24 bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent-color selection:bg-bg-selected"
                />
                <span className="text-xs text-text-secondary">기본값: 14px</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="settings-font-family" className="block text-sm font-medium">글꼴</label>
                <button
                  type="button"
                  onClick={() => setFontFamily("")}
                  className="text-xs text-text-secondary underline underline-offset-2 hover:text-text-primary"
                >
                  기본값으로 되돌리기
                </button>
              </div>
              <input
                id="settings-font-family"
                type="text"
                value={fontFamily}
                onChange={(e) => setFontFamily(e.target.value)}
                spellCheck={false}
                className="w-full bg-bg-primary border border-border-color rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-color"
                placeholder={'예: D2Coding, "Noto Sans KR"'}
              />
              <p className="text-xs text-text-secondary">
                입력한 글꼴 뒤에는 기본 시스템 글꼴이 자동으로 붙습니다.
              </p>
              <div
                className="rounded border border-border-color bg-bg-primary px-3 py-3"
                style={{
                  fontFamily: buildFontFamilyStack(fontFamily),
                }}
              >
                <p className="text-sm text-text-primary">
                  파일 이름, 메뉴, 경로, 단축키까지 모두 이 글꼴을 사용합니다.
                </p>
                <p className="text-xs text-text-secondary">
                  {fontFamily || DEFAULT_FONT_FAMILY}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="settings-panel-width" className="block text-sm font-medium">왼쪽 패널 너비 (%)</label>
              <div className="flex items-center gap-2">
                <input
                  id="settings-panel-width"
                  type="number"
                  min="10"
                  max="90"
                  value={panelLeftRatio}
                  onChange={(e) => setPanelLeftRatio(e.target.value)}
                  className="w-24 bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent-color selection:bg-bg-selected"
                />
                <span className="text-xs text-text-secondary">기본값: 50%</span>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="settings-window-size" className="block text-sm font-medium">창 크기 프리셋</label>
              <select
                id="settings-window-size"
                value={selectedPreset}
                onChange={(e) => setSelectedPreset(e.target.value)}
                className="w-full bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent-color"
              >
                <option value="">현재 크기 유지</option>
                {WINDOW_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-text-secondary mt-1">
                수동으로 창 크기를 조절하면 그 값이 자동으로 기억됩니다.
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-border-color">
              <label className="block text-sm font-medium">버전 및 업데이트</label>
              <div className="flex items-center justify-between bg-bg-primary border border-border-color rounded p-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <span className="text-text-secondary">현재 버전:</span>
                    <span className="font-mono font-bold text-text-primary">
                      v{useUpdateStore((s) => s.currentVersion)}
                    </span>
                  </div>
                  {useUpdateStore((s) => s.status === "checking") && (
                    <div className="flex items-center space-x-1.5 text-blue-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>최신 버전 확인 중...</span>
                    </div>
                  )}
                  {useUpdateStore((s) => s.status === "latest") && (
                    <div className="flex items-center space-x-1.5 text-green-500">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>현재 최신 버전을 사용하고 있습니다.</span>
                    </div>
                  )}
                  {useUpdateStore((s) => s.status === "available") && (
                    <div className="flex items-center space-x-1.5 text-blue-500 font-medium">
                      <span>새 버전(v{useUpdateStore.getState().updateInfo?.version}) 사용 가능</span>
                    </div>
                  )}
                  {useUpdateStore((s) => s.status === "error") && (
                    <div className="text-red-500">
                      {useUpdateStore.getState().errorMessage || "업데이트 확인 실패"}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => useUpdateStore.getState().checkForUpdates({ force: true })}
                  disabled={useUpdateStore((s) => s.status === "checking")}
                  className="flex items-center space-x-1 px-3 py-1.5 rounded border border-border-color bg-bg-secondary hover:bg-hover-item disabled:opacity-50 transition-colors font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>업데이트 확인</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-8 flex justify-end gap-2">
            <button
              onClick={closeDialog}
              className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-secondary hover:bg-bg-hover rounded border border-border-color focus:outline-none focus:ring-1 focus:ring-accent-color transition-colors"
            >
              취소
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-selected hover:opacity-90 rounded border border-transparent focus:outline-none focus:ring-1 focus:ring-white transition-opacity"
            >
              저장
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
