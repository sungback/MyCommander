// 파일 항목을 아이콘·이름 스타일·확장자 배지로 변환하는 진입점(resolveEntryVisual).
import { FileEntry } from "../../../types/file";
import {
  APP_BUNDLE_EXTENSIONS,
  ARCHIVE_EXTENSIONS,
  ARCHIVE_LABEL_SUFFIX_CLASSES,
  ARCHIVE_LABEL_SUFFIXES,
  ARCHIVE_SUFFIXES,
  AUDIO_EXTENSIONS,
  CODE_EXTENSIONS,
  CONFIG_EXTENSIONS,
  DATA_EXTENSIONS,
  DOCUMENT_EXTENSIONS,
  DOCUMENT_FILENAMES,
  EXTENSION_LABEL_CLASS_OVERRIDES,
  EXTENSION_LABEL_OVERRIDES,
  FILENAME_LABEL_CLASS_OVERRIDES,
  FILENAME_LABEL_OVERRIDES,
  IMAGE_EXTENSIONS,
  INSTALLER_EXTENSIONS,
  PDF_EXTENSIONS,
  PRESENTATION_EXTENSIONS,
  SPREADSHEET_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "./fileVisualCatalog";
import { FILE_VISUALS, HIDDEN_FILE_VISUAL } from "./fileVisualDefinitions";
import { resolveDirectoryVisual } from "./fileVisualFolders";
import { getFileExtension, getNameStem } from "./fileVisualNames";
import type {
  EntryVisual,
  EntryVisualGroup,
  FileVisualGroup,
  ResolveEntryVisualOptions,
} from "./fileVisualTypes";

export type {
  EntryVisual,
  EntryVisualGroup,
  EntryVisualSlot,
  ResolveEntryVisualOptions,
} from "./fileVisualTypes";
export { getFileExtension } from "./fileVisualNames";

// .tar.gz 같은 복합 확장자는 마지막 확장자(gz)만으로는 알 수 없어 접미사도 함께 검사한다.
const isArchiveName = (name: string, extension: string | null) => {
  const lowerName = name.toLowerCase();
  return (
    ARCHIVE_SUFFIXES.some((suffix) => lowerName.endsWith(suffix)) ||
    (extension !== null && ARCHIVE_EXTENSIONS.has(extension))
  );
};

const toShortLabel = (value: string) =>
  value.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 3);

const getExtensionLabel = (name: string, group: EntryVisualGroup) => {
  const lowerName = name.toLowerCase();

  if (group === "file-archive") {
    const archiveLabel = ARCHIVE_LABEL_SUFFIXES.find(([suffix]) =>
      lowerName.endsWith(suffix)
    )?.[1];
    if (archiveLabel) {
      return archiveLabel.toLowerCase();
    }
  }

  const extension = getFileExtension(name);
  if (extension !== null) {
    return (EXTENSION_LABEL_OVERRIDES[extension] ?? toShortLabel(extension)).toLowerCase();
  }

  const nameStem = getNameStem(name);
  return (FILENAME_LABEL_OVERRIDES[nameStem] ?? "FILE").toLowerCase();
};

// 확장자별 색상 지정이 없을 때 그룹 단위의 기본 배지 색상으로 대체한다.
const getGroupFallbackExtensionClassName = (group: EntryVisualGroup) => {
  switch (group) {
    case "file-pdf":
      return "theme-tc-ext-pdf";
    case "file-spreadsheet":
      return "theme-tc-ext-xls";
    case "file-presentation":
      return "theme-tc-ext-ppt";
    case "file-data":
      return "theme-tc-ext-data";
    case "file-image":
      return "theme-tc-ext-image";
    case "file-archive":
      return "theme-tc-ext-archive";
    case "file-code":
      return "theme-tc-ext-code";
    case "file-config":
      return "theme-tc-ext-config";
    case "file-audio":
      return "theme-tc-ext-audio";
    case "file-video":
      return "theme-tc-ext-video";
    case "file-installer":
    case "file-app":
      return "theme-tc-ext-program";
    default:
      return "theme-tc-ext-document";
  }
};

const getExtensionLabelClassName = (name: string, group: EntryVisualGroup) => {
  const lowerName = name.toLowerCase();

  if (group === "file-archive") {
    const archiveClassName = ARCHIVE_LABEL_SUFFIX_CLASSES.find(([suffix]) =>
      lowerName.endsWith(suffix)
    )?.[1];
    if (archiveClassName) {
      return archiveClassName;
    }
  }

  const extension = getFileExtension(name);
  if (extension !== null) {
    return (
      EXTENSION_LABEL_CLASS_OVERRIDES[extension] ??
      getGroupFallbackExtensionClassName(group)
    );
  }

  const nameStem = getNameStem(name);
  return FILENAME_LABEL_CLASS_OVERRIDES[nameStem] ?? getGroupFallbackExtensionClassName(group);
};

// 판정 순서가 곧 우선순위다(이미지·압축·미디어·설치 파일이 코드·문서보다 먼저). 어느 것에도 안 맞으면 file-default.
const getFileGroup = (entry: FileEntry): FileVisualGroup => {
  const extension = getFileExtension(entry.name);
  const nameStem = getNameStem(entry.name);

  if (extension !== null && IMAGE_EXTENSIONS.has(extension)) {
    return "file-image";
  }

  if (isArchiveName(entry.name, extension)) {
    return "file-archive";
  }

  if (extension !== null && AUDIO_EXTENSIONS.has(extension)) {
    return "file-audio";
  }

  if (extension !== null && VIDEO_EXTENSIONS.has(extension)) {
    return "file-video";
  }

  if (extension !== null && INSTALLER_EXTENSIONS.has(extension)) {
    return "file-installer";
  }

  if (extension !== null && APP_BUNDLE_EXTENSIONS.has(extension)) {
    return "file-app";
  }

  if (extension !== null && CODE_EXTENSIONS.has(extension)) {
    return "file-code";
  }

  if (extension !== null && CONFIG_EXTENSIONS.has(extension)) {
    return "file-config";
  }

  if (extension !== null && PDF_EXTENSIONS.has(extension)) {
    return "file-pdf";
  }

  if (extension !== null && SPREADSHEET_EXTENSIONS.has(extension)) {
    return "file-spreadsheet";
  }

  if (extension !== null && PRESENTATION_EXTENSIONS.has(extension)) {
    return "file-presentation";
  }

  if (extension !== null && DATA_EXTENSIONS.has(extension)) {
    return "file-data";
  }

  if (
    (extension !== null && DOCUMENT_EXTENSIONS.has(extension)) ||
    DOCUMENT_FILENAMES.has(nameStem)
  ) {
    return "file-document";
  }

  return "file-default";
};

const withExtensionLabel = (
  visual: EntryVisual,
  entry: FileEntry,
  markerGroup: EntryVisualGroup = visual.group
): EntryVisual => ({
  ...visual,
  extensionLabel: getExtensionLabel(entry.name, markerGroup),
  extensionLabelClassName: getExtensionLabelClassName(entry.name, markerGroup),
});

/** 항목(폴더/파일)의 표시용 시각 정보를 반환한다. 숨김 파일은 숨김 스타일을 쓰되 배지는 원래 그룹 기준이다. */
export const resolveEntryVisual = (
  entry: FileEntry,
  options: ResolveEntryVisualOptions = {}
): EntryVisual => {
  if (entry.kind === "directory") {
    return resolveDirectoryVisual(entry, options);
  }

  if (entry.isHidden) {
    return withExtensionLabel(HIDDEN_FILE_VISUAL, entry, getFileGroup(entry));
  }

  const group = getFileGroup(entry);
  const visual = FILE_VISUALS[group];

  return withExtensionLabel(visual, entry);
};
