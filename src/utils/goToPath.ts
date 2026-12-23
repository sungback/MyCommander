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

/** Tab 자동완성용으로 입력을 상위 폴더(구분자로 끝남)와 쓰다 만 이름으로 나눈다. 구분자가 없으면 null이다. */
export const splitForCompletion = (input: string) => {
  const text = input.trimStart().replace(/^['"]/, "").replace(/['"]$/, "");
  const isUnix = text.startsWith("/") || text.startsWith("~");
  // unix에서 역슬래시는 구분자가 아니라 터미널 이스케이프다.
  const cut = isUnix ? text.lastIndexOf("/") : Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));

  if (cut < 0) {
    return null;
  }

  const unescape = (part: string) => (isUnix ? part.replace(/\\(.)/g, "$1") : part);
  return {
    head: unescape(text.slice(0, cut + 1)),
    prefix: unescape(text.slice(cut + 1)),
  };
};

// 대소문자와 NFC/NFD 차이를 무시하고 비교하기 위한 형태.
const foldName = (name: string) => name.normalize("NFC").toLowerCase();

/** 쓰다 만 이름으로 시작하는 폴더 이름을 이름순으로 돌려준다. 이름 자체는 바꾸지 않는다. */
export const matchNames = (names: string[], prefix: string) =>
  names
    .filter((name) => foldName(name).startsWith(foldName(prefix)))
    .sort((left, right) => left.localeCompare(right));

/** 후보들이 공통으로 시작하는 부분. */
export const commonPrefix = (names: string[]) => {
  const [first = [], ...rest] = names.map((name) => Array.from(name.normalize("NFC")));
  let length = 0;

  while (
    length < first.length &&
    rest.every((chars) => chars[length]?.toLowerCase() === first[length].toLowerCase())
  ) {
    length += 1;
  }

  return first.slice(0, length).join("");
};
