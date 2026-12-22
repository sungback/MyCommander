// ZIP 항목 선택 체크박스. 폴더의 일부만 고른 상태는 indeterminate로 보여 준다.
import React, { useEffect, useRef } from "react";

export interface ZipSelection {
  selected: ReadonlySet<number>;
  toggle: (indices: number[]) => void;
}

interface ZipSelectCheckboxProps {
  indices: number[];
  name: string;
  selection: ZipSelection;
}

export const ZipSelectCheckbox: React.FC<ZipSelectCheckboxProps> = ({
  indices,
  name,
  selection,
}) => {
  const ref = useRef<HTMLInputElement>(null);
  const count = indices.filter((index) => selection.selected.has(index)).length;
  const checked = indices.length > 0 && count === indices.length;

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && !checked;
  }, [count, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      // 미리보기의 Space 닫기 처리에서 제외해 Space로 체크할 수 있게 한다.
      data-zip-select
      aria-label={`${name} 선택`}
      checked={checked}
      onChange={() => selection.toggle(indices)}
      onClick={(event) => event.stopPropagation()}
      className="shrink-0 accent-accent-color"
    />
  );
};
