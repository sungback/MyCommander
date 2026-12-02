import type { ZipEntryPreview } from "../../../types/zipPreview";

export interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  modified?: string | null;
  children: Map<string, TreeNode>;
}

export const buildTree = (entries: ZipEntryPreview[]): TreeNode => {
  const root: TreeNode = {
    name: "root",
    fullPath: "",
    isDir: true,
    size: 0,
    compressedSize: 0,
    children: new Map(),
  };

  for (const entry of entries) {
    const parts = entry.path.replace(/\/$/, "").split("/");
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const isDir = !isLast || entry.isDir;

      let child = current.children.get(part);
      if (!child) {
        child = {
          name: part,
          fullPath: parts.slice(0, i + 1).join("/"),
          isDir,
          size: isLast ? entry.size : 0,
          compressedSize: isLast ? entry.compressedSize : 0,
          modified: isLast ? entry.modified : undefined,
          children: new Map(),
        };
        current.children.set(part, child);
      } else if (isLast && !entry.isDir) {
        child.isDir = false;
        child.size = entry.size;
        child.compressedSize = entry.compressedSize;
        child.modified = entry.modified;
      }
      current = child;
    }
  }

  // Calculate cumulative sizes for directory nodes
  const calcSizes = (node: TreeNode): { size: number; compressedSize: number } => {
    let size = node.size;
    let compressedSize = node.compressedSize;
    for (const child of node.children.values()) {
      const childRes = calcSizes(child);
      if (node.isDir) {
        size += childRes.size;
        compressedSize += childRes.compressedSize;
      }
    }
    node.size = size;
    node.compressedSize = compressedSize;
    return { size, compressedSize };
  };

  calcSizes(root);
  return root;
};
