// 경로 문자열 도우미(Windows·Unix 공용). 표시용·비교용·접근용 경로를 구분해 다룬다.
const WINDOWS_EXTENDED_UNC_PREFIX = "\\\\?\\UNC\\";
const WINDOWS_EXTENDED_PATH_PREFIX = "\\\\?\\";

/** Windows 확장 경로 접두어(\\?\, \\?\UNC\)를 제거해 사용자에게 보이는 형태로 되돌린다. */
export function stripWindowsExtendedPathPrefix(path: string): string {
  if (path.startsWith(WINDOWS_EXTENDED_UNC_PREFIX)) {
    return `\\\\${path.slice(WINDOWS_EXTENDED_UNC_PREFIX.length)}`;
  }

  if (path.startsWith(WINDOWS_EXTENDED_PATH_PREFIX)) {
    const rest = path.slice(WINDOWS_EXTENDED_PATH_PREFIX.length);
    if (/^[A-Z]:[\\/]/i.test(rest)) {
      return rest;
    }
  }

  return path;
}

/** 기준 경로의 구분자(Windows 여부)를 따라 하위 이름을 붙인다. */
export function joinPath(base: string, child: string): string {
  base = stripWindowsExtendedPathPrefix(base);
  // Simple check for Windows vs Unix paths
  const isWindows = base.includes("\\") || /^[A-Z]:/i.test(base);
  const sep = isWindows ? "\\" : "/";
  
  if (base.endsWith(sep)) {
    return base + child;
  }
  return base + sep + child;
}

export function getParentPath(path: string): string {
  path = stripWindowsExtendedPathPrefix(path);
  const isWindows = path.includes("\\") || /^[A-Z]:/i.test(path);
  const sep = isWindows ? "\\" : "/";
  
  const parts = path.split(sep).filter(Boolean);
  if (parts.length <= 1) return path; // root
  parts.pop();
  
  let res = parts.join(sep);
  if (!isWindows && path.startsWith("/")) res = "/" + res;
  if (isWindows && res.length === 2 && res.endsWith(":")) res += "\\";
  
  return res;
}

export function isWindowsPath(path: string): boolean {
  path = stripWindowsExtendedPathPrefix(path);
  return path.includes("\\") || /^[A-Z]:/i.test(path);
}

export function isAbsolutePath(path: string): boolean {
  path = stripWindowsExtendedPathPrefix(path);
  return /^([A-Z]:[\\/]|\/|\\\\)/i.test(path);
}

export function getPathDirectoryName(path: string): string {
  path = stripWindowsExtendedPathPrefix(path);
  const normalized = path.replace(/[\\/]+$/, "") || path;

  if (normalized === "/") {
    return "/";
  }

  if (/^[A-Z]:$/i.test(normalized)) {
    return `${normalized}\\`;
  }

  const slashIndex = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));

  if (slashIndex < 0) {
    return "";
  }

  if (slashIndex === 0) {
    return normalized.startsWith("\\\\") ? normalized : "/";
  }

  const parentPath = normalized.slice(0, slashIndex);
  if (/^[A-Z]:$/i.test(parentPath)) {
    return `${parentPath}\\`;
  }

  return parentPath;
}

/**
 * 경로 비교용 키를 만든다. 한글 NFC 통일, 구분자 통일, 끝 슬래시 제거를 하고
 * 대소문자를 구분하지 않는 Windows 드라이브·UNC 경로만 소문자로 바꾼다.
 * 화면 표시나 파일 접근에는 쓰지 않는다.
 */
export function normalizePathForComparison(path: string): string {
  path = stripWindowsExtendedPathPrefix(path);
  const normalized = path.normalize("NFC").replace(/\\/g, "/");
  const driveRootMatch = normalized.match(/^([A-Z]:)\/?$/i);

  if (driveRootMatch) {
    return `${driveRootMatch[1].toLowerCase()}/`;
  }

  if (normalized === "/") {
    return "/";
  }

  const withoutTrailingSeparators =
    normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;

  if (/^[A-Z]:\//i.test(withoutTrailingSeparators) || withoutTrailingSeparators.startsWith("//")) {
    return withoutTrailingSeparators.toLowerCase();
  }

  return withoutTrailingSeparators;
}

export function arePathsEquivalent(left: string, right: string): boolean {
  return normalizePathForComparison(left) === normalizePathForComparison(right);
}

/** 실제 접근 경로를 고른다. resolvedPath가 빈 문자열이어도 currentPath로 대체해야 하므로 `??`로 바꾸지 않는다. */
export function coalescePanelPath(
  resolvedPath: string | null | undefined,
  currentPath: string
): string {
  return typeof resolvedPath === "string" && resolvedPath.length > 0
    ? resolvedPath
    : currentPath;
}

/** targetPath가 basePath와 같거나 그 하위인지 확인한다. 접두어만 같은 형제 폴더(예: /a/b와 /a/bc)는 하위로 보지 않는다. */
export function isSameOrNestedPath(basePath: string, targetPath: string): boolean {
  const normalizedBase = normalizePathForComparison(basePath);
  const normalizedTarget = normalizePathForComparison(targetPath);
  const nestedPrefix = normalizedBase.endsWith("/")
    ? normalizedBase
    : `${normalizedBase}/`;

  return (
    normalizedTarget === normalizedBase ||
    normalizedTarget.startsWith(nestedPrefix)
  );
}

export interface BreadcrumbPart {
  label: string;
  path: string;
}

/** 경로를 루트부터 단계별 이동 경로로 쪼갠다. */
export function getBreadcrumbParts(path: string): BreadcrumbPart[] {
  path = stripWindowsExtendedPathPrefix(path);
  if (!path) {
    return [];
  }

  if (isWindowsPath(path)) {
    const normalized = path.replace(/\//g, "\\");
    const [drive = ""] = normalized.split("\\");
    const segments = normalized.split("\\").filter(Boolean).slice(1);
    const root = drive ? `${drive}\\` : normalized;
    const parts: BreadcrumbPart[] = [{ label: root, path: root }];

    let currentPath = root.replace(/\\$/, "");
    for (const segment of segments) {
      currentPath = `${currentPath}\\${segment}`;
      parts.push({ label: segment, path: currentPath });
    }

    return parts;
  }

  const segments = path.split("/").filter(Boolean);
  const parts: BreadcrumbPart[] = [{ label: "/", path: "/" }];

  let currentPath = "";
  for (const segment of segments) {
    currentPath += `/${segment}`;
    parts.push({ label: segment, path: currentPath });
  }

  return parts;
}
