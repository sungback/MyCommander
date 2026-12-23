import { describe, expect, it } from "vitest";
import { parseTypedPath } from "./goToPath";

describe("parseTypedPath", () => {
  it.each([
    ["  /tmp/lab/ ", "/tmp/lab"],
    ["/", "/"],
    ["~", "/Users/me"],
    ["~/강의 자료", "/Users/me/강의 자료"],
    ["'/tmp/My Folder'", "/tmp/My Folder"],
    ["/tmp/My\\ Folder\\ \\(1\\)", "/tmp/My Folder (1)"],
    ["C:\\Users\\me\\", "C:\\Users\\me"],
    ["C:\\", "C:\\"],
    ["\\\\server\\share", "\\\\server\\share"],
  ])("%s → %s", (input, expected) => {
    expect(parseTypedPath(input, "/Users/me")).toBe(expected);
  });

  it.each(["", "lab", "./lab", "~other/lab"])("절대 경로가 아닌 %j는 거절한다", (input) => {
    expect(parseTypedPath(input, "/Users/me")).toBeNull();
  });
});
