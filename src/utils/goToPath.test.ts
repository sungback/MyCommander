import { describe, expect, it } from "vitest";
import { commonPrefix, matchNames, parseTypedPath, splitForCompletion } from "./goToPath";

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

describe("Tab 자동완성 도우미", () => {
  it.each([
    ["~/Doc", "~/", "Doc"],
    ["/tmp/", "/tmp/", ""],
    ["'/tmp/My Fo", "/tmp/", "My Fo"],
    ["/tmp/My\\ Fo", "/tmp/", "My Fo"],
    ["C:\\Users\\me", "C:\\Users\\", "me"],
  ])("%s를 상위 폴더와 이름으로 나눈다", (input, head, prefix) => {
    expect(splitForCompletion(input)).toEqual({ head, prefix });
  });

  it("대소문자와 NFD를 무시하고 찾되 원래 이름을 돌려준다", () => {
    const nfd = "강의".normalize("NFD");
    expect(matchNames(["Downloads", "Documents", nfd], "do")).toEqual(["Documents", "Downloads"]);
    expect(matchNames([nfd], "강")).toEqual([nfd]);
  });

  it("공통으로 시작하는 부분을 구한다", () => {
    expect(commonPrefix(["Documents", "downloads"])).toBe("Do");
    expect(commonPrefix(["lab-1", "lab-2"])).toBe("lab-");
  });
});
