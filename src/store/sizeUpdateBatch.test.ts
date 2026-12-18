import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePanelStore } from "./panelStore";
import { batchedSizeActions, flushSizeUpdates, SIZE_UPDATE_BATCH_MS } from "./sizeUpdateBatch";

describe("size update batch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePanelStore.setState({ sizeCache: {}, sizeStatusCache: {}, sizeCacheStale: {} });
  });
  afterEach(() => {
    flushSizeUpdates();
    vi.useRealTimers();
  });

  it("applies queued updates in order with a single notification", () => {
    const listener = vi.fn();
    const before = usePanelStore.getState().sizeCache;
    const unsubscribe = usePanelStore.subscribe(listener);

    batchedSizeActions.updateEntrySizeEstimate("left", "/batch/a", 1, "estimated");
    batchedSizeActions.setEntrySizeStatus("left", "/batch/a", "calculating");
    batchedSizeActions.updateEntrySize("left", "/batch/a", 10);
    batchedSizeActions.updateEntrySize("left", "/batch/b", 20);
    expect(listener).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SIZE_UPDATE_BATCH_MS);
    unsubscribe();

    const state = usePanelStore.getState();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(state.sizeCache).toEqual({ "/batch/a": 10, "/batch/b": 20 });
    expect(state.sizeStatusCache).toEqual({ "/batch/a": "exact", "/batch/b": "exact" });
    expect(before).toEqual({});
  });

  it("does not restore a size that is invalidated while queued", () => {
    batchedSizeActions.updateEntrySize("left", "/batch/c", 30);

    usePanelStore.getState().invalidateEntrySizes(["/batch/c"]);
    vi.advanceTimersByTime(SIZE_UPDATE_BATCH_MS);

    expect(usePanelStore.getState().sizeCache["/batch/c"]).toBeUndefined();
  });

  it("marks a queued size stale when a change arrives before the flush", () => {
    batchedSizeActions.updateEntrySize("left", "/batch/d", 40);

    usePanelStore.getState().markEntrySizesStale(["/batch/d"]);

    expect(usePanelStore.getState().sizeCache["/batch/d"]).toBe(40);
    expect(usePanelStore.getState().sizeCacheStale["/batch/d"]).toBe(true);
  });
});
