// 주소 표시줄에 직접 입력하거나 붙여넣은 경로를 앱이 여는 형태로 바꾼다.

const QUOTED = /^(['"])(.*)\1$/s;
const ABSOLUTE = /^(\/|[A-Za-z]:[\\/]|\\\\)/;

/**
 * 따옴표, 터미널의 역슬래시 이스케이프, `~`를 풀어 절대 경로를 돌려준다. 절대 경로가 아니면 null이다.
 * 파일명은 NFD·NFC를 바꾸지 않는다.
 */
export const parseTypedPath = (input: string, homeDir: string): string | null => {
  let path = input.trim();
  const quoted = QUOTED.exec(path);

  if (quoted) {
    path = quoted[2];
  } else if (path.startsWith("/") || path.startsWith("~")) {
    // Windows 경로의 역슬래시는 구분자이므로 unix 형태에서만 푼다.
    path = path.replace(/\\(.)/g, "$1");
  }

  if (path === "~" || path.startsWith("~/")) {
    path = homeDir.replace(/[\\/]+$/, "") + path.slice(1);
  }

  if (!ABSOLUTE.test(path)) {
    return null;
  }

  // 끝의 구분자는 떼되 루트("/", "C:\\")는 남긴다.
  const trimmed = path.replace(/(?<=[^\\/:])[\\/]+$/, "");
  return trimmed || path;
};
