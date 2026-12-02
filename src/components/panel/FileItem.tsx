// 파일 목록의 한 행(아이콘·이름·크기·날짜). 크기 상태 표시와 선택·커서·드롭 힌트 스타일을 담당한다.
import React, { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { FileEntry, ViewMode } from "../../types/file";
import { ChevronDown, ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { formatDate, formatSize } from "../../utils/format";
import { getUnicodeFilenameDisplay } from "../../utils/unicodeFilename";
import { resolveEntryVisual } from "./visuals/fileVisuals";
import { isLikelyCloudStoragePath } from "./size/backgroundDirSizeHelpers";
import { getHasHardLinks, getSizeScannedAt } from "../../store/panelStoreFileHelpers";
import { formatElapsedSince } from "../../utils/format";

const THUMBNAIL_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "avif",
]);

const getExt = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

// 폴더 크기 상태별 표기: ...(추정 중), N+(진행·부분 결과), ~N(빠른 추정), ≥N(권한으로 못 읽은 항목 제외한 하한값), N(정확).
const getEntrySizeText = (entry: FileEntry) => {
  if (entry.kind !== "directory" || entry.name === "..") {
    return formatSize(entry.size);
  }

  switch (entry.sizeStatus) {
    case "estimating":
      return "...";
    case "calculating":
      return entry.size === undefined || entry.size === null
        ? "calc..."
        : `${formatSize(entry.size)}+`;
    case "estimated":
      if (entry.size === undefined || entry.size === null) {
        return "...";
      }
      // 추정에서 하위 폴더를 세지 못해 0이 나온 값은 빈 폴더로 오해하지 않게 숨긴다.
      return entry.size === 0 ? "-" : `~${formatSize(entry.size)}`;
    case "partial":
      return entry.size === undefined || entry.size === null
        ? "-"
        : `${formatSize(entry.size)}+`;
    case "exact":
      return entry.size === undefined || entry.size === null
        ? "-"
        : formatSize(entry.size);
    case "limited":
      return entry.size === undefined || entry.size === null
        ? "-"
        : `≥${formatSize(entry.size)}`;
    case "error":
    case "unknown":
      return "-";
    default:
      return entry.size === undefined || entry.size === null
        ? "-"
        : formatSize(entry.size);
  }
};

const getEntrySizeTitle = (entry: FileEntry) => {
  const title = getEntrySizeBaseTitle(entry);
  if (!title) {
    return title;
  }

  // 값이 있는 상태에서만 계산 시각을 덧붙인다(계산 중이거나 실패한 경우는 제외).
  const hasValue =
    entry.sizeStatus === "exact" ||
    entry.sizeStatus === "limited" ||
    entry.sizeStatus === "estimated" ||
    entry.sizeStatus === "partial";
  const elapsed = hasValue ? formatElapsedSince(getSizeScannedAt(entry.path)) : "";

  const withElapsed = elapsed ? `${title} ${elapsed}에 계산한 값입니다.` : title;
  // 다른 폴더와 공유하는 하드링크 파일이 있으면 합계가 맞지 않아 보일 수 있다.
  return hasValue && getHasHardLinks(entry.path)
    ? `${withElapsed} 하드링크 파일을 포함합니다. 같은 파일을 여러 폴더가 공유하면 각 폴더에 전체 크기가 잡히고, 상위 폴더에서는 한 번만 계산됩니다.`
    : withElapsed;
};

const getEntrySizeBaseTitle = (entry: FileEntry) => {
  if (entry.kind !== "directory" || entry.name === "..") {
    return undefined;
  }

  switch (entry.sizeStatus) {
    case "estimating":
      return "크기를 추정하는 중입니다.";
    case "calculating":
      return "정확한 크기를 계산하는 중입니다.";
    case "estimated":
      if (entry.size === 0) {
        return "빠른 추정으로는 크기를 알 수 없습니다. 폴더 용량 계산을 실행하면 정확한 크기를 확인할 수 있습니다.";
      }
      return isLikelyCloudStoragePath(entry.path)
        ? "클라우드 동기화 폴더라 자동으로 정확히 계산하지 않습니다. 폴더 용량 계산을 실행하면 정확한 크기를 확인할 수 있습니다."
        : "빠른 추정 크기입니다.";
    case "partial":
      return isLikelyCloudStoragePath(entry.path)
        ? "클라우드 동기화 폴더의 부분 계산 결과입니다. 폴더 용량 계산을 실행하면 정확한 크기를 확인할 수 있습니다."
        : "부분 계산 결과입니다. 접근할 수 없는 항목이 있을 수 있습니다.";
    case "exact":
      return "정확히 계산된 크기입니다.";
    case "limited":
      return "접근 권한이 없는 항목을 뺀 크기입니다. 실제 크기는 이보다 클 수 있습니다.";
    case "error":
      return "크기를 계산하지 못했습니다.";
    case "unknown":
      return "아직 계산되지 않은 크기입니다.";
    default:
      return undefined;
  }
};

// 이미지 파일의 작은 썸네일. 로드에 실패하면 일반 아이콘(fallback)으로 되돌린다.
interface ThumbnailImgProps {
  path: string;
  fallback: React.ReactNode;
  size: number;
}

const ThumbnailImg: React.FC<ThumbnailImgProps> = React.memo(({ path, fallback, size }) => {
  const [failed, setFailed] = useState(false);

  if (failed) return <>{fallback}</>;

  return (
    <img
      src={convertFileSrc(path)}
      alt=""
      width={size}
      height={size}
      className="object-cover rounded-sm shrink-0"
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
      loading="lazy"
      draggable={false}
    />
  );
});

interface FileItemProps {
  entry: FileEntry;
  // 확장된 하위 폴더 항목의 들여쓰기 단계.
  depth?: number;
  canExpand?: boolean;
  isExpanded?: boolean;
  isSelected?: boolean;
  isCursor?: boolean;
  isActivePanel?: boolean;
  // 드래그 중인 원본 행(흐리게 표시).
  isDragSource?: boolean;
  // 잘라내기 클립보드에 담긴 행(흐리게 표시).
  isCut?: boolean;
  // 드래그 hover 중인 폴더 행의 드롭 가능(copy)/불가(blocked) 표시.
  dropHint?: "copy" | "blocked" | null;
  viewMode?: ViewMode;
  gitMark?: string;
  onClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  onToggleExpand?: () => void;
}

/** 파일 목록 한 행. React.memo로 감싸 가상 스크롤 중 불필요한 재렌더를 줄인다. */
export const FileItem: React.FC<FileItemProps> = React.memo(({
  entry,
  depth = 0,
  canExpand = false,
  isExpanded = false,
  isSelected,
  isCursor,
  isActivePanel,
  isDragSource = false,
  isCut = false,
  dropHint = null,
  viewMode = "detailed",
  gitMark,
  onClick,
  onDoubleClick,
  onToggleExpand,
}) => {
  const isDir = entry.kind === "directory";
  const isHidden = Boolean(entry.isHidden);
  const disclosureOffset = depth * 14;
  // 커서가 겹친 선택 행은 커서 스타일이 우선하므로 선택 배경·글자색은 커서가 없을 때만 쓴다.
  const isSelectionRow = Boolean(isSelected && !isCursor);
  const visual = resolveEntryVisual(entry, { isExpanded });
  const filenameDisplay = getUnicodeFilenameDisplay(entry.name);
  const showThumbnail = !isDir && THUMBNAIL_EXTENSIONS.has(getExt(entry.name));
  const Icon = visual.icon;
  const isDetailed = viewMode === "detailed";
  const rowTextClass = isSelectionRow ? "theme-selection-text" : visual.nameClassName;
  const secondaryTextClass = isSelectionRow ? "theme-selection-text" : "text-text-secondary";
  const iconClassName = visual.iconClassName;
  const iconWrapperClassName = showThumbnail
    ? "theme-file-thumbnail-shell"
    : visual.iconWrapperClassName;
  const overlayClassName = visual.overlayClassName;
  const extensionLabel = visual.extensionLabel;
  const extensionLabelClassName = visual.extensionLabelClassName;
  const entrySizeText = getEntrySizeText(entry);
  const entrySizeTitle = getEntrySizeTitle(entry);
  // 계산 중인 크기는 스크린 리더에 busy로 알린다.
  const isSizeBusy =
    entry.kind === "directory" &&
    (entry.sizeStatus === "estimating" || entry.sizeStatus === "calculating");
  const renderIconContents = () => (
    <>
      <Icon
        size={visual.iconSize}
        className={iconClassName}
        strokeWidth={visual.iconStrokeWidth ?? 1.9}
        fill={visual.iconFillOpacity ? "currentColor" : undefined}
        fillOpacity={visual.iconFillOpacity}
      />
      {extensionLabel ? (
        <span
          aria-hidden="true"
          className={clsx("theme-tc-extension-label", extensionLabelClassName)}
        >
          {extensionLabel}
        </span>
      ) : null}
      {overlayClassName ? (
        <span
          aria-hidden="true"
          className={clsx("theme-tc-overlay", overlayClassName)}
        />
      ) : null}
    </>
  );

  return (
    <div
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      role="option"
      aria-selected={Boolean(isSelected)}
      className={clsx(
        "flex items-center border-b border-transparent group select-none font-mono cursor-default",
        {
          "bg-bg-selected theme-selection-text": isSelectionRow,
          // 활성 패널의 커서 행은 강조색 배경·테두리로 눈에 띄게, 비활성 패널은 옅게 표시한다
          "bg-accent-color/20 ring-1 ring-inset ring-accent-color/70": isCursor && isActivePanel,
          "border-dotted border-border-color bg-bg-hover": isCursor && !isActivePanel,
          "text-text-primary hover:bg-bg-hover/50": !isSelected && !isCursor,
          "text-error-color/80": isSelected && isCursor,
          "opacity-60": isHidden && !isSelected,
          "opacity-55": isDragSource,
          "opacity-40": isCut,
          "bg-emerald-500/10 ring-1 ring-inset ring-emerald-400/70": dropHint === "copy",
          "bg-red-500/8 ring-1 ring-inset ring-red-400/70": dropHint === "blocked",
        }
      )}
      style={{ height: "var(--app-row-height)", fontSize: "var(--app-font-size)" }}
    >
      <div
        className={clsx(
          "flex-1 px-2 flex items-center gap-2 overflow-hidden whitespace-nowrap text-ellipsis",
          isDetailed && "border-r border-border-color/30"
        )}
        style={{ paddingLeft: `${8 + disclosureOffset}px` }}
      >
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
          onToggleExpand?.();
          }}
          className={clsx(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded text-text-secondary transition-colors",
            canExpand ? "hover:bg-bg-hover/70" : "pointer-events-none opacity-0"
          )}
          tabIndex={-1}
          aria-label={isExpanded ? "Collapse folder preview" : "Expand folder preview"}
        >
          {canExpand ? (
            isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
          ) : null}
        </button>
        <span className={clsx("relative shrink-0", iconWrapperClassName)}>
          {showThumbnail ? (
            <ThumbnailImg
              path={entry.path}
              size={16}
              fallback={
                <span className={clsx("relative shrink-0", visual.iconWrapperClassName)}>
                  {renderIconContents()}
                </span>
              }
            />
          ) : (
            renderIconContents()
          )}
        </span>
        <span
          className={clsx("truncate", rowTextClass, {
            [visual.nameWeightClassName]: Boolean(visual.nameWeightClassName),
          })}
        >
          {filenameDisplay.displayName}
        </span>
        {gitMark && (
          <span className={clsx(
            "text-xs ml-1 shrink-0 font-semibold",
            isSelectionRow
              ? "theme-selection-text"
              : gitMark === "M" ? "text-yellow-400"
              : gitMark === "A" ? "text-green-400"
              : gitMark === "D" ? "text-red-400"
              : gitMark === "?" ? "text-zinc-400"
              : gitMark === "~" ? "text-blue-400"
              : rowTextClass
          )}>
            {gitMark}
          </span>
        )}
        {dropHint ? (
          <span
            className={clsx(
              "ml-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide",
              dropHint === "copy"
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-red-500/20 text-red-300"
            )}
          >
            {dropHint === "copy" ? "복사" : "불가"}
          </span>
        ) : null}
      </div>
      {isDetailed ? (
        <>
          <div
            className={clsx(
              "px-2 text-right border-r border-border-color/30 shrink-0",
              secondaryTextClass
            )}
            style={{ width: "var(--col-size-width, 96px)" }}
            title={entrySizeTitle}
            aria-label={entrySizeTitle ? `Size: ${entrySizeText}. ${entrySizeTitle}` : undefined}
            aria-busy={isSizeBusy || undefined}
          >
            {entrySizeText}
          </div>
          <div
            className={clsx("px-2 whitespace-nowrap shrink-0", secondaryTextClass)}
            style={{ width: "var(--col-date-width, 144px)" }}
          >
            {formatDate(entry.lastModified)}
          </div>
        </>
      ) : null}
    </div>
  );
});
