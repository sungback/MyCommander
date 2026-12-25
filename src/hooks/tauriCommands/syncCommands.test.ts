import { describe, it, expect, vi, beforeEach } from "vitest";
import { syncCommands } from "./syncCommands";

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

beforeEach(() => {
  mockInvoke.mockReset();
});

const makeRawItem = (status: string) => ({
  rel_path: "file.txt",
  left_path: "/left/file.txt",
  right_path: "/right/file.txt",
  left_kind: "file",
  right_kind: "file",
  left_revision: "revision-left",
  right_revision: "revision-right",
  status,
});

describe("syncCommands", () => {
  it("passes the compared revisions and exact paths to copy_sync_file", async () => {
    await syncCommands.copySyncFile("/left/file.txt", "/right/File.txt", "revision-left", "revision-right");
    expect(mockInvoke).toHaveBeenCalledWith("copy_sync_file", {
      source_path: "/left/file.txt",
      target_path: "/right/File.txt",
      source_revision: "revision-left",
      target_revision: "revision-right",
    });
  });

  describe("compareDirectories", () => {
    it("calls compare_directories with snake_case args", async () => {
      mockInvoke.mockResolvedValue({ items: [], skipped: [] });
      await syncCommands.compareDirectories("/left", "/right");
      expect(mockInvoke).toHaveBeenCalledWith("compare_directories", {
        left: "/left",
        right: "/right",
        show_hidden: false,
      });
    });

    it("maps raw snake_case fields to camelCase", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("Identical")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0]).toMatchObject({
        relPath: "file.txt",
        leftPath: "/left/file.txt",
        rightPath: "/right/file.txt",
        leftKind: "file",
        rightKind: "file",
        leftRevision: "revision-left",
        rightRevision: "revision-right",
        status: "Identical",
      });
    });

    it("LeftOnly → direction: toRight", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("LeftOnly")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("toRight");
    });

    it("LeftNewer → direction: toRight", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("LeftNewer")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("toRight");
    });

    it("RightOnly → direction: toLeft", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("RightOnly")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("toLeft");
    });

    it("RightNewer → direction: toLeft", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("RightNewer")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("toLeft");
    });

    it("Different → direction: skip", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("Different")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("skip");
    });

    it("Identical → direction: skip", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("Identical")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("skip");
    });

    it("Unknown status → direction: skip", async () => {
      mockInvoke.mockResolvedValue({ items: [makeRawItem("Unknown")], skipped: [] });
      const result = await syncCommands.compareDirectories("/left", "/right");
      expect(result.items[0].direction).toBe("skip");
    });

    it("passes show_hidden: true when arg is true", async () => {
      mockInvoke.mockResolvedValue({ items: [], skipped: [] });
      await syncCommands.compareDirectories("/left", "/right", true);
      expect(mockInvoke).toHaveBeenCalledWith("compare_directories", {
        left: "/left",
        right: "/right",
        show_hidden: true,
      });
    });
  });

  describe("syncWatchedDirectories", () => {
    it("calls sync_watched_directories with paths", async () => {
      mockInvoke.mockResolvedValue(undefined);
      await syncCommands.syncWatchedDirectories(["/a", "/b"]);
      expect(mockInvoke).toHaveBeenCalledWith("sync_watched_directories", {
        paths: ["/a", "/b"],
      });
    });
  });
});
