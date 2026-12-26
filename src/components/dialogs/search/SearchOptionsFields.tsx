// 검색 옵션 입력 폼(정규식, 대소문자, 종류, 확장자, 크기, 수정일, 결과 수). 값 변환은 searchOptions 도우미가 맡는다.
import type { SearchOptions } from "../../../types/search";
import {
  formatDateInput,
  formatExtensionsInput,
  parseDateEndMs,
  parseDateStartMs,
  parseExtensionsInput,
  parseOptionalNumberInput,
} from "./searchOptions";

/** 옵션 키에 맞는 값 타입만 받도록 key와 value를 연결한 변경 콜백. */
export type SearchOptionChange = <K extends keyof SearchOptions>(
  key: K,
  value: SearchOptions[K]
) => void;

interface SearchOptionsFieldsProps {
  searchOptions: SearchOptions;
  onChange: SearchOptionChange;
}

/** 검색 옵션 필드 묶음. 상태는 갖지 않고 onChange로 상위에 변경을 알린다. */
export const SearchOptionsFields = ({
  searchOptions,
  onChange,
}: SearchOptionsFieldsProps) => (
  // 창이 낮으면 옵션 영역이 줄어들며 스크롤해, 아래 결과 목록이 가려지지 않게 한다.
  <div className="mb-3 overflow-y-auto rounded border border-border-color bg-bg-secondary/30 p-3 text-xs custom-scrollbar">
    <div className="grid grid-cols-2 gap-3">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={searchOptions.useRegex}
          onChange={(event) => onChange("useRegex", event.target.checked)}
        />
        <span>Use regex</span>
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={searchOptions.caseSensitive}
          onChange={(event) => onChange("caseSensitive", event.target.checked)}
        />
        <span>Case sensitive</span>
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={searchOptions.includeHidden}
          onChange={(event) => onChange("includeHidden", event.target.checked)}
        />
        <span>Include hidden files</span>
      </label>
      <label className="col-span-2 flex items-center gap-2">
        <input
          type="checkbox"
          // 내용 검색에만 적용된다.
          checked={searchOptions.scope === "content" && searchOptions.excludeDependencyDirs}
          disabled={searchOptions.scope !== "content"}
          onChange={(event) => onChange("excludeDependencyDirs", event.target.checked)}
        />
        <span>Skip node_modules and target folders</span>
      </label>
      <label className="flex flex-col gap-1">
        <span>Entry kind</span>
        <select
          aria-label="Entry kind"
          // 내용 검색은 항상 파일만 대상으로 한다.
          value={searchOptions.scope === "content" ? "files" : searchOptions.entryKind}
          disabled={searchOptions.scope === "content"}
          onChange={(event) =>
            onChange("entryKind", event.target.value as SearchOptions["entryKind"])
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value="all">All</option>
          <option value="files">Files only</option>
          <option value="directories">Directories only</option>
        </select>
      </label>
      <label className="col-span-2 flex flex-col gap-1">
        <span>Extensions</span>
        <input
          aria-label="Extensions"
          value={formatExtensionsInput(searchOptions.extensions)}
          onChange={(event) =>
            onChange("extensions", parseExtensionsInput(event.target.value))
          }
          placeholder=".txt, md, rs"
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Min size (bytes)</span>
        <input
          aria-label="Min size (bytes)"
          type="number"
          min="0"
          value={searchOptions.minSizeBytes ?? ""}
          onChange={(event) =>
            onChange("minSizeBytes", parseOptionalNumberInput(event.target.value))
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Max size (bytes)</span>
        <input
          aria-label="Max size (bytes)"
          type="number"
          min="0"
          value={searchOptions.maxSizeBytes ?? ""}
          onChange={(event) =>
            onChange("maxSizeBytes", parseOptionalNumberInput(event.target.value))
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Modified after</span>
        <input
          aria-label="Modified after"
          type="date"
          value={formatDateInput(searchOptions.modifiedAfterMs)}
          onChange={(event) =>
            onChange("modifiedAfterMs", parseDateStartMs(event.target.value))
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Modified before</span>
        <input
          aria-label="Modified before"
          type="date"
          value={formatDateInput(searchOptions.modifiedBeforeMs)}
          onChange={(event) =>
            // "이전" 날짜는 그날 23:59:59.999로 변환되어 선택한 날짜 당일까지 포함한다.
            onChange("modifiedBeforeMs", parseDateEndMs(event.target.value))
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Max results</span>
        <input
          aria-label="Max results"
          type="number"
          min="1"
          value={searchOptions.maxResults}
          onChange={(event) =>
            onChange(
              "maxResults",
              // 비우면 최소값 1로 되돌려 결과 수가 0·빈 값이 되지 않게 한다.
              parseOptionalNumberInput(event.target.value) ?? 1
            )
          }
          className="bg-bg-primary border border-border-color rounded px-2 py-1.5 text-sm"
        />
      </label>
    </div>
  </div>
);
