import { create } from "zustand";
import type { PanelId } from "../types/file";

interface UiState {
  // 주소 표시줄이 경로 입력창으로 바뀐 패널. 저장하지 않는다.
  pathInputPanel: PanelId | null;
  openPathInput: (panel: PanelId) => void;
  closePathInput: () => void;
  showFavoritesPanel: boolean;
  toggleFavoritesPanel: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  showFavoritesPanel: true,
  pathInputPanel: null,
  openPathInput: (panel) => set({ pathInputPanel: panel }),
  closePathInput: () => set({ pathInputPanel: null }),
  toggleFavoritesPanel: () =>
    set((state) => ({ showFavoritesPanel: !state.showFavoritesPanel })),
}));
