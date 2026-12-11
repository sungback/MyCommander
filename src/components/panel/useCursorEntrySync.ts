// 커서를 "행 번호"가 아니라 "항목"에 붙여 두고, 보이는 행이 바뀌면 번호를 다시 맞춘다.
import { useEffect, useRef } from "react";
import { usePanelStore } from "../../store/panelStore";
import type { PanelId } from "../../types/file";
import type { VisibleEntryRow } from "./fileListRows";

interface UseCursorEntrySyncArgs {
  panelId: PanelId;
  listKey: string;
  visibleRows: VisibleEntryRow[];
  cursorIndex: number;
}

export const useCursorEntrySync = ({
  panelId,
  listKey,
  visibleRows,
  cursorIndex,
}: UseCursorEntrySyncArgs) => {
  const storedEntry = usePanelStore((s) =>
    panelId === "left" ? s.leftPanel.cursorEntry : s.rightPanel.cursorEntry
  );
  const setCursorEntry = usePanelStore((s) => s.setCursorEntry);
  const previousRef = useRef<{ key: string; rows: VisibleEntryRow[] } | null>(
    null
  );

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { key: listKey, rows: visibleRows };
    const indexOf = (path: string) =>
      visibleRows.findIndex((row) => row.entry.path === path);

    // ".."는 늘 맨 위라 따라갈 필요가 없고, 이동 직후 남은 값이 다른 폴더와 겹칠 수 있다.
    if (storedEntry && storedEntry.name !== "..") {
      let found = indexOf(storedEntry.path);

      // 커서 항목이 사라졌으면 이전 목록에서 그다음(없으면 앞) 항목을 잇는다.
      if (found === -1 && previous?.key === listKey) {
        const old = previous.rows.findIndex(
          (row) => row.entry.path === storedEntry.path
        );
        if (old !== -1) {
          const candidates = [
            ...previous.rows.slice(old + 1),
            ...previous.rows.slice(0, old).reverse(),
          ];
          for (const row of candidates) {
            if (row.entry.name === "..") continue;
            found = indexOf(row.entry.path);
            if (found !== -1) break;
          }
        }
      }

      if (found !== -1 && found !== cursorIndex) {
        setCursorEntry(panelId, visibleRows[found].entry, found);
        return;
      }
    }

    const current = visibleRows[cursorIndex]?.entry ?? null;
    // 행 객체는 렌더마다 새로 만들어지므로 경로·종류가 달라졌을 때만 기록한다.
    if (
      storedEntry === undefined ||
      storedEntry?.path !== current?.path ||
      storedEntry?.kind !== current?.kind
    ) {
      setCursorEntry(panelId, current);
    }
  });
};
