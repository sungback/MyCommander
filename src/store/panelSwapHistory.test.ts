import { beforeEach, describe, expect, it } from "vitest";
import { usePanelStore } from "./panelStore";

beforeEach(() => {
  usePanelStore.setState(usePanelStore.getInitialState());
});

describe("swapPanels history", () => {
  it("goes back to the swapped-in folder after navigating", () => {
    const store = usePanelStore.getState();
    store.setPath("left", "/a");
    store.setPath("right", "/b");
    store.swapPanels();
    usePanelStore.getState().setPath("left", "/c");
    usePanelStore.getState().goBack("left");

    expect(usePanelStore.getState().leftPanel.currentPath).toBe("/b");
  });
});
