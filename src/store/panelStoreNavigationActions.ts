// 패널 이동(경로 설정·뒤로/앞으로·새로고침) 액션. 리듀서 결과를 저장하고 방문 기록을 남긴다.
import {
  bumpPanelExpandedChildrenVersion,
  getPanelKey,
  navigatePanelHistory,
  refreshPanelState,
  setPanelPath,
  setPanelPendingCursorName,
  setPanelResolvedPath,
} from "./panelStoreReducers";
import { persistPanelUpdate } from "./panelStorePersistence";
import {
  panelUpdate,
  type PanelStoreActions,
  type PanelStoreSet,
} from "./panelStoreActionTypes";
import { useLocationHistoryStore } from "./locationHistoryStore";

type NavigationActions = Pick<
  PanelStoreActions,
  | "bumpExpandedChildrenVersion"
  | "goBack"
  | "goForward"
  | "refreshPanel"
  | "setPath"
  | "setPendingCursorName"
  | "setResolvedPath"
>;

/** 패널 스토어에 합쳐지는 이동 관련 액션을 만든다. */
export const createPanelStoreNavigationActions = (
  set: PanelStoreSet
): NavigationActions => ({
  setPath: (panel, path, pendingCursorName) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = setPanelPath(
        state[panelKey],
        path,
        pendingCursorName
      );

      persistPanelUpdate(state, panel, nextPanelState);
      useLocationHistoryStore.getState().recordLocation(path);

      return panelUpdate(panelKey, nextPanelState);
    }),

  // 표시 경로(currentPath)는 유지하고 실제 접근 경로(resolvedPath)만 바꾼다. 이동이 아니므로 저장·방문 기록은 하지 않는다.
  setResolvedPath: (panel, path) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = setPanelResolvedPath(state[panelKey], path);

      return panelUpdate(panelKey, nextPanelState);
    }),

  setPendingCursorName: (panel, name) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = setPanelPendingCursorName(state[panelKey], name);

      return panelUpdate(panelKey, nextPanelState);
    }),

  refreshPanel: (panel) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = refreshPanelState(state[panelKey]);

      return {
        [panelKey]: nextPanelState,
      };
    }),

  // 확장된 하위 폴더 목록을 다시 읽게 하는 신호용 버전 값만 올린다.
  bumpExpandedChildrenVersion: (panel) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = bumpPanelExpandedChildrenVersion(state[panelKey]);

      return {
        [panelKey]: nextPanelState,
      };
    }),

  goBack: (panel) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = navigatePanelHistory(state[panelKey], -1);
      // 되돌아갈 기록이 없으면 상태를 바꾸지 않는다.
      if (!nextPanelState) return state;

      persistPanelUpdate(state, panel, nextPanelState);
      useLocationHistoryStore
        .getState()
        .recordLocation(nextPanelState.currentPath);

      return panelUpdate(panelKey, nextPanelState);
    }),

  goForward: (panel) =>
    set((state) => {
      const panelKey = getPanelKey(panel);
      const nextPanelState = navigatePanelHistory(state[panelKey], 1);
      if (!nextPanelState) return state;

      persistPanelUpdate(state, panel, nextPanelState);
      useLocationHistoryStore
        .getState()
        .recordLocation(nextPanelState.currentPath);

      return panelUpdate(panelKey, nextPanelState);
    }),
});
