// 좌우 두 파일의 내용을 줄 단위로 비교해 보여 주는 읽기 전용 대화상자. 비교 로직은 features/fileCompare에 있다.
import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2 } from "lucide-react";
import { getErrorMessage, useFileSystem } from "../../hooks/useFileSystem";
import { loadFileComparison, type CompareRow, type FileComparison } from "../../features/fileCompare";
import { useDialogStore } from "../../store/dialogStore";
import { focusActivePanelList } from "../../utils/panelFocus";

// 한 번에 그리는 행 수 상한. 변경이 이보다 많으면 나머지는 생략한다.
const MAX_RENDERED_ROWS = 3000;

type CompareState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; comparison: FileComparison };

let jobCounter = 0;
const nextJobId = () => `compare-${Date.now()}-${jobCounter++}`;

const CELL_BASE = "px-2 py-0.5 whitespace-pre overflow-hidden text-ellipsis";
const NUMBER_CELL = "px-1 py-0.5 text-right text-text-secondary select-none";

const CompareRowView: React.FC<{ row: CompareRow }> = ({ row }) => {
  if (row.kind === "skip") {
    return (
      <div
        role="row"
        className="px-2 py-0.5 text-center text-text-secondary bg-bg-secondary border-y border-border-color"
      >
        <span role="cell">… {row.count}줄 동일</span>
      </div>
    );
  }
  const leftTone = row.kind === "removed" || row.kind === "changed" ? "bg-red-500/15" : "";
  const rightTone = row.kind === "added" || row.kind === "changed" ? "bg-green-500/15" : "";
  return (
    <div role="row" className="grid grid-cols-[3rem_1fr_3rem_1fr] min-w-0">
      <div role="cell" className={`${NUMBER_CELL} ${leftTone}`}>
        {row.leftNo ?? ""}
      </div>
      <div role="cell" className={`${CELL_BASE} ${leftTone}`} title={row.leftText ?? undefined}>
        {row.leftText ?? ""}
      </div>
      <div role="cell" className={`${NUMBER_CELL} ${rightTone}`}>
        {row.rightNo ?? ""}
      </div>
      <div role="cell" className={`${CELL_BASE} ${rightTone}`} title={row.rightText ?? undefined}>
        {row.rightText ?? ""}
      </div>
    </div>
  );
};

const HASH_REASON_TEXT = {
  binary: "바이너리 파일이라 줄 단위 비교를 할 수 없습니다. SHA-256으로 같은지만 확인했습니다.",
  encoding: "UTF-8이 아닌 문자가 있어 줄 단위 비교를 믿을 수 없습니다. SHA-256으로 같은지만 확인했습니다.",
  unreadable: "텍스트로 읽지 못해 SHA-256으로 같은지만 확인했습니다.",
} as const;

// 비교 결과 종류별 표시: 너무 다름(diff 생략) / 해시 비교(바이너리·읽기 실패) / 줄 단위 diff.
const ComparisonBody: React.FC<{ comparison: FileComparison }> = ({ comparison }) => {
  if (comparison.kind === "too-different") {
    return (
      <p className="text-sm text-yellow-400" role="status">
        차이가 너무 많거나 줄 수가 너무 많아 줄 단위 비교를 생략했습니다. 두 파일은 서로 많이 다릅니다.
      </p>
    );
  }

  if (comparison.kind === "hash") {
    return (
      <div className="space-y-2 text-sm" role="status">
        <p className={comparison.same ? "text-green-400" : "text-red-400"}>
          {comparison.same ? "두 파일의 내용이 같습니다." : "두 파일의 내용이 다릅니다."}
        </p>
        <p className="text-xs text-text-secondary">{HASH_REASON_TEXT[comparison.reason]}</p>
        {comparison.reason === "unreadable" ? (
          <p className="text-xs text-text-secondary break-all">사유: {comparison.readError}</p>
        ) : null}
        <p className="text-xs font-mono break-all">왼쪽: {comparison.leftHash}</p>
        <p className="text-xs font-mono break-all">오른쪽: {comparison.rightHash}</p>
      </div>
    );
  }

  const { stats, rows, identical, lineEndingsDiffer } = comparison;
  // 줄 내용은 같고 줄바꿈 형식이나 BOM만 다른 경우를 따로 알린다.
  if (identical) {
    return (
      <p className="text-sm text-green-400" role="status">
        {lineEndingsDiffer
          ? "줄 내용은 같습니다. 줄바꿈 형식이나 BOM만 다릅니다."
          : "두 파일의 내용이 같습니다."}
      </p>
    );
  }

  const visibleRows = rows.slice(0, MAX_RENDERED_ROWS);
  return (
    <div className="space-y-2 min-h-0 flex flex-col">
      <p className="text-xs text-text-secondary" role="status">
        추가 {stats.added}줄 · 삭제 {stats.removed}줄 · 수정 {stats.changed}줄 (같은 줄은 접었습니다. 줄바꿈 형식 차이는 무시합니다.)
      </p>
      <div
        role="table"
        aria-label="File differences"
        className="border border-border-color rounded overflow-auto font-mono text-xs min-h-0"
      >
        {visibleRows.map((row, index) => (
          <CompareRowView key={index} row={row} />
        ))}
        {rows.length > visibleRows.length ? (
          <div role="row" className="px-2 py-1 text-center text-yellow-400">
            <span role="cell">… 이후 {rows.length - visibleRows.length}개 행은 표시하지 않았습니다</span>
          </div>
        ) : null}
      </div>
    </div>
  );
};

// 좌우 파일 두 개의 내용을 나란히 비교하는 읽기 전용 대화상자.
export const FileCompareDialog: React.FC = () => {
  const isOpen = useDialogStore((state) => state.openDialog === "fileCompare");
  const targets = useDialogStore((state) => state.fileCompareTargets);
  const closeDialog = useDialogStore((state) => state.closeDialog);
  const fs = useFileSystem();
  const [state, setState] = useState<CompareState>({ status: "loading" });

  // 열릴 때마다 두 파일을 읽는다. 닫히거나 대상이 바뀌면 늦게 온 결과는 버린다.
  useEffect(() => {
    if (!isOpen || !targets) {
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    loadFileComparison(fs, targets.leftPath, targets.rightPath, nextJobId())
      .then((comparison) => {
        if (!cancelled) {
          setState({ status: "done", comparison });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Failed to compare files:", error);
        setState({ status: "error", message: getErrorMessage(error, "파일을 비교하지 못했습니다.") });
      });
    return () => {
      cancelled = true;
    };
  }, [fs, isOpen, targets]);

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && closeDialog()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm" />
        <Dialog.Content
          aria-busy={state.status === "loading"}
          // 닫은 뒤 포커스를 패널 목록으로 돌려 키보드 조작을 이어 가게 한다.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusActivePanelList();
          }}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg-panel border border-border-color rounded shadow-xl w-[1000px] max-w-[95vw] max-h-[85vh] z-50 p-4 focus:outline-none text-text-primary flex flex-col gap-3"
        >
          <Dialog.Title className="text-sm font-bold border-b border-border-color pb-2">
            Compare Files
          </Dialog.Title>
          <Dialog.Description className="sr-only">
            Compare the contents of the two selected files line by line.
          </Dialog.Description>

          {targets ? (
            <div className="grid grid-cols-2 gap-2 text-xs text-text-secondary">
              <div className="truncate" title={targets.leftPath}>
                왼쪽: {targets.leftName}
              </div>
              <div className="truncate" title={targets.rightPath}>
                오른쪽: {targets.rightName}
              </div>
            </div>
          ) : null}

          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            {state.status === "loading" ? (
              <div className="flex items-center gap-2 py-8 justify-center text-sm text-text-secondary" role="status">
                <Loader2 className="w-4 h-4 animate-spin text-accent-color" />
                Comparing files...
              </div>
            ) : null}
            {state.status === "error" ? (
              <p className="text-sm text-red-400" role="alert">
                {state.message}
              </p>
            ) : null}
            {state.status === "done" ? <ComparisonBody comparison={state.comparison} /> : null}
          </div>

          <div className="flex justify-end border-t border-border-color pt-3">
            <button
              type="button"
              autoFocus
              onClick={closeDialog}
              className="px-4 py-1.5 min-w-[80px] text-sm bg-bg-selected hover:opacity-90 rounded border border-transparent focus:outline-none focus:ring-1 focus:ring-white transition-opacity"
            >
              Close
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
