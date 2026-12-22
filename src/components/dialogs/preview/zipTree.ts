import type { ZipEntryPreview } from "../../../types/zipPreview";

export interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  modified?: string | null;
  children: Map<string, TreeNode>;
  // 이 경로 자체를 가리키는 entries 순번(폴더 항목이 없는 ZIP의 폴더는 비어 있다).
  ownIndices: number[];
  // 자신과 모든 하위 항목의 순번. 선택 체크에 쓴다.
  entryIndices: number[];
}

export const buildTree = (entries: ZipEntryPreview[]): TreeNode => {
  const root: TreeNode = {
    name: "root",
    fullPath: "",
    isDir: true,
    size: 0,
    compressedSize: 0,
    children: new Map(),
    ownIndices: [],
    entryIndices: [],
  };

  for (const [index, entry] of entries.entries()) {
    // 역슬래시로 저장한 Windows 아카이브도 폴더 구조로 묶는다.
    const parts = entry.path.replace(/\\/g, "/").replace(/\/$/, "").split("/");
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
          ownIndices: [],
          entryIndices: [],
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
    current.ownIndices.push(index);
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

  const collectIndices = (node: TreeNode): number[] => {
    node.entryIndices = [...node.ownIndices];
    for (const child of node.children.values()) {
      for (const index of collectIndices(child)) node.entryIndices.push(index);
    }
    return node.entryIndices;
  };

  collectIndices(root);
  return root;
};
