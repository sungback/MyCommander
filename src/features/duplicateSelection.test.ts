import { describe, expect, it } from "vitest";
import type { DuplicateGroup } from "../hooks/tauriCommands/duplicateCommands";
import {
  canMark,
  getDeletionPaths,
  markAllExceptKeeper,
  pickKeeper,
  sumMarkedBytes,
  toggleMark,
} from "./duplicateSelection";

const group: DuplicateGroup = {
  size: 100,
  files: [
    { path: "/r/old/a.txt", name: "a.txt", modifiedMs: 1000 },
    { path: "/r/b.txt", name: "b.txt", modifiedMs: 3000 },
    { path: "/r/deep/er/c.txt", name: "c.txt", modifiedMs: 2000 },
  ],
};

describe("pickKeeper", () => {
  it("keeps the newest, the oldest or the shortest path", () => {
    expect(pickKeeper(group, "newest").path).toBe("/r/b.txt");
    expect(pickKeeper(group, "oldest").path).toBe("/r/old/a.txt");
    expect(pickKeeper(group, "shortest-path").path).toBe("/r/b.txt");
  });

  it("never prefers a file with unknown modified time", () => {
    const unknown: DuplicateGroup = {
      size: 1,
      files: [
        { path: "/x/unknown", name: "unknown", modifiedMs: null },
        { path: "/x/known-longer", name: "known-longer", modifiedMs: 5 },
      ],
    };
    expect(pickKeeper(unknown, "newest").path).toBe("/x/known-longer");
    expect(pickKeeper(unknown, "oldest").path).toBe("/x/known-longer");
  });

  it("breaks ties by shorter path, then alphabetical order", () => {
    const tied: DuplicateGroup = {
      size: 1,
      files: [
        { path: "/z/bb", name: "bb", modifiedMs: 7 },
        { path: "/z/aa", name: "aa", modifiedMs: 7 },
        { path: "/z/c", name: "c", modifiedMs: 7 },
      ],
    };
    expect(pickKeeper(tied, "newest").path).toBe("/z/c");
    expect(pickKeeper({ ...tied, files: tied.files.slice(0, 2) }, "oldest").path).toBe("/z/aa");
  });
});

describe("markAllExceptKeeper", () => {
  it("marks every file except one keeper per group", () => {
    const other: DuplicateGroup = {
      size: 5,
      files: [
        { path: "/q/1", name: "1", modifiedMs: 1 },
        { path: "/q/2", name: "2", modifiedMs: 2 },
      ],
    };

    const marks = markAllExceptKeeper([group, other], "newest");

    expect([...marks].sort()).toEqual(["/q/1", "/r/deep/er/c.txt", "/r/old/a.txt"]);
  });
});

describe("toggleMark", () => {
  it("refuses to mark the last unmarked file of a group", () => {
    const marks = new Set(["/r/old/a.txt", "/r/deep/er/c.txt"]);

    expect(canMark(group, "/r/b.txt", marks)).toBe(false);
    expect(toggleMark(group, "/r/b.txt", marks)).toBe(marks);
  });

  it("marks and unmarks without touching the original set", () => {
    const empty = new Set<string>();

    const marked = toggleMark(group, "/r/b.txt", empty);
    expect(marked.has("/r/b.txt")).toBe(true);
    expect(empty.size).toBe(0);

    const unmarked = toggleMark(group, "/r/b.txt", marked);
    expect(unmarked.has("/r/b.txt")).toBe(false);
  });
});

describe("getDeletionPaths", () => {
  it("returns marked paths", () => {
    expect(getDeletionPaths([group], new Set(["/r/b.txt"]))).toEqual(["/r/b.txt"]);
  });

  it("ignores a group whose files are all marked", () => {
    const all = new Set(group.files.map((file) => file.path));

    expect(getDeletionPaths([group], all)).toEqual([]);
  });
});

describe("sumMarkedBytes", () => {
  it("multiplies the group size by the marked count", () => {
    expect(sumMarkedBytes([group], new Set(["/r/b.txt", "/r/old/a.txt"]))).toBe(200);
  });
});
