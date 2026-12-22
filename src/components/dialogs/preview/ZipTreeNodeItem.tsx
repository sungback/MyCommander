// ZIP 트리 뷰의 노드 한 줄(폴더 또는 파일)과 확장자별 아이콘.
import React, { useCallback, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
} from "lucide-react";
import { formatSize } from "../../../utils/format";
import type { TreeNode } from "./zipTree";
import { ZipSelectCheckbox, type ZipSelection } from "./ZipSelectCheckbox";

/** 폴더 여부와 확장자에 따라 아이콘을 고른다. 모르는 확장자는 기본 파일 아이콘이다. */
export const getFileIcon = (fileName: string, isDir: boolean, isExpanded?: boolean) => {
  if (isDir) {
    return isExpanded ? (
      <FolderOpen size={15} className="text-amber-400 shrink-0" />
    ) : (
      <Folder size={15} className="text-amber-400 shrink-0" />
    );
  }

  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";

  switch (ext) {
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "svg":
    case "bmp":
    case "ico":
      return <FileImage size={15} className="text-emerald-400 shrink-0" />;

    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "html":
    case "css":
    case "json":
    case "py":
    case "rs":
    case "go":
    case "c":
    case "cpp":
    case "h":
    case "sh":
      return <FileCode size={15} className="text-sky-400 shrink-0" />;

    case "txt":
    case "md":
    case "log":
    case "pdf":
    case "doc":
    case "docx":
      return <FileText size={15} className="text-blue-300 shrink-0" />;

    case "zip":
    case "tar":
    case "gz":
    case "rar":
    case "7z":
      return <FileArchive size={15} className="text-purple-400 shrink-0" />;

    case "mp4":
    case "mov":
    case "avi":
    case "mkv":
    case "webm":
      return <FileVideo size={15} className="text-rose-400 shrink-0" />;

    case "mp3":
    case "wav":
    case "flac":
    case "ogg":
    case "m4a":
      return <FileAudio size={15} className="text-pink-400 shrink-0" />;

    default:
      return <File size={15} className="text-text-secondary shrink-0" />;
  }
};

// expandAllSignal의 id는 같은 expanded 값을 연속으로 눌러도 effect가 다시 실행되게 하려고 매번 올린다.
export interface ZipTreeNodeProps {
  node: TreeNode;
  depth: number;
  searchQuery: string;
  expandAllSignal: { expanded: boolean; id: number } | null;
  // 없으면 체크박스를 그리지 않는다.
  selection?: ZipSelection;
}

/** 트리 노드를 재귀적으로 그린다. 처음에는 깊이 2 미만만 펼쳐 둔다. */
export const ZipTreeNodeItem: React.FC<ZipTreeNodeProps> = ({
  node,
  depth,
  searchQuery,
  expandAllSignal,
  selection,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(depth < 2);

  React.useEffect(() => {
    if (expandAllSignal !== null) {
      setIsExpanded(expandAllSignal.expanded);
    }
  }, [expandAllSignal]);

  React.useEffect(() => {
    if (searchQuery.trim()) {
      setIsExpanded(true);
    }
  }, [searchQuery]);

  const toggleExpand = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded((prev) => !prev);
  }, []);

  const sortedChildren = useMemo(() => {
    return Array.from(node.children.values()).sort((a, b) => {
      // Directories first, then alphabetical
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [node.children]);

  // Filter check
  // 이름이 맞거나, 하위 항목이 있는 자식이 있으면 남긴다. 깊은 후손까지 검사하지 않는 근사 필터라 일치 없는 폴더가 남을 수 있다.
  const matchesSearch = !searchQuery.trim() || node.name.toLowerCase().includes(searchQuery.toLowerCase());
  const hasMatchingChild = sortedChildren.some(
    (c) => c.name.toLowerCase().includes(searchQuery.toLowerCase()) || c.children.size > 0
  );

  if (searchQuery.trim() && !matchesSearch && !hasMatchingChild) {
    return null;
  }

  return (
    <div className="font-mono text-xs select-text">
      <div
        onClick={node.isDir ? toggleExpand : undefined}
        className={`flex items-center justify-between py-1 px-2 rounded hover:bg-bg-hover/70 transition-colors group ${
          node.isDir ? "cursor-pointer" : ""
        }`}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {node.isDir ? (
            <span className="text-text-secondary group-hover:text-text-primary p-0.5">
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          ) : (
            <span className="w-4" />
          )}

          {selection && (
            <ZipSelectCheckbox
              indices={node.entryIndices}
              name={node.name}
              selection={selection}
            />
          )}

          {getFileIcon(node.name, node.isDir, isExpanded)}

          <span
            className={`truncate ${
              node.isDir
                ? "font-semibold text-text-primary"
                : "text-text-primary font-normal"
            }`}
          >
            {node.name}
          </span>
        </div>

        <div className="flex items-center gap-4 text-text-secondary shrink-0 text-[11px] font-sans">
          <span className="w-16 text-right tabular-nums">
            {node.isDir ? (
              <span className="text-text-secondary/50 text-[10px]">
                {node.children.size}개
              </span>
            ) : (
              formatSize(node.size)
            )}
          </span>
          <span className="w-32 text-right hidden sm:inline tabular-nums text-text-secondary/60 text-[10px]">
            {node.modified ?? "-"}
          </span>
        </div>
      </div>

      {node.isDir && isExpanded && (
        <div className="border-l border-border-color/30 ml-3">
          {sortedChildren.map((child) => (
            <ZipTreeNodeItem
              key={child.fullPath}
              node={child}
              depth={depth + 1}
              searchQuery={searchQuery}
              expandAllSignal={expandAllSignal}
              selection={selection}
            />
          ))}
        </div>
      )}
    </div>
  );
};
