# MyCommander — 구현 컨텍스트

React 19·TypeScript·Vite 프런트엔드와 Tauri v2·Rust 백엔드로 구성된 크로스플랫폼 파일 매니저입니다. 스타일은 Tailwind CSS v4, 공유 상태는 Zustand, 프런트엔드 테스트는 Vitest와 Testing Library를 사용합니다. 의존성과 실행 명령의 실제 값은 [package.json](package.json), Rust 의존성은 [Cargo.toml](src-tauri/Cargo.toml)을 확인합니다.

사용법은 [README.md](README.md)(영문)·[README-ko.md](README-ko.md)(한국어), 작업 규칙은 [AGENTS.md](AGENTS.md), 이어서 할 일은 `TASKS.md`(로컬 전용, 저장소에 커밋하지 않음)를 참고합니다.

실행: Node.js 22에서 `npm ci` 후 `npm run tauri dev`. `npm run dev`는 화면만 확인합니다.

@AGENTS.md

## 설계 정책

아래 동작은 의도된 정책입니다. 관련 변경을 요청받지 않았다면 유지합니다.

- **파일명:** 한글 이름을 NFD로 강제 변환하지 않습니다. NFC 이름이 분해되지 않도록 보존합니다.
- **새 파일 입력:** 기본 파일명은 빈 칸입니다. `New File.txt` 같은 값을 미리 넣지 않습니다.
- **표시 경로와 접근 경로:** `currentPath`는 UI·히스토리용이고 `resolvedPath`는 실제 파일 접근용입니다. CloudStorage와 symlink에서도 표시 경로를 유지합니다. 접근 경로 선택에는 [path.ts](src/utils/path.ts)의 `coalescePanelPath`를 사용합니다. 이 함수는 빈 `resolvedPath`도 처리하므로 단순한 `??`로 대체하지 않습니다.
- **덮어쓰기:** 복사·이동의 폴더 덮어쓰기는 합칩니다. 대상에만 있는 파일을 지우지 않습니다. 파일 덮어쓰기 복사는 임시 파일을 거치고, 덮어쓰기 이동은 되돌리기에 등록하지 않습니다. 같은 이름의 원본 여러 개를 덮어쓰거나 원본을 품은 폴더에 덮어쓰는 작업은 거부합니다.
- **이름·압축:** 이름 바꾸기의 같은 항목 판정은 링크를 따라가지 않습니다. 선택 압축의 작업 폴더는 `target_dir`이 아니라 선택 경로에서 정하며, unix에서는 폴더 안의 링크를 링크로 저장합니다. 선택 항목 자체에 링크가 있으면 내용이 빠지지 않게 그 압축 전체에서 링크를 따라갑니다. 새 폴더는 같은 이름이 있으면 실패합니다. 체크섬은 일반 파일만 받습니다.
- **삭제:** 휴지통 이동과 영구 삭제를 구분합니다. 휴지통 이동 실패를 영구 삭제로 대체하지 않습니다. 영구 삭제의 `confirmed_path_count` 확인을 유지합니다.

## 코드 위치

| 위치 | 역할 |
|---|---|
| `src/components/` | dialogs, panel, favorites, layout UI. dialogs는 jobs/palette/preview/search/sync, panel은 drag/selection/size/visuals로 역할 분리 |
| `src/features/` | 파일 작업·동기화 등 기능 로직 |
| `src/hooks/tauriCommands/` | 프런트엔드 Tauri 명령 클라이언트 |
| `src/hooks/useFileSystem.ts` | 컴포넌트·일반 훅이 사용하는 파일시스템 facade |
| `src/store/` | Zustand 상태, 영속화, 패널 갱신 |
| `src/utils/` / `src/types/` | 경로·공유 도우미 / 타입 |
| `src-tauri/src/commands/fs/` | 파일 조회·작업·압축 |
| `src-tauri/src/commands/jobs/` | 작업 큐·진행·실행·영속화 |
| `src-tauri/src/commands/system/` | 드라이브·경로·메뉴·실행 |
| `e2e/` | 실제 앱 E2E (`npm run test:e2e`, CI는 `.github/workflows/e2e.yml`, 릴리즈 게이트 아님) |
| `src-tauri/src/lib.rs` | Tauri 앱 구성과 명령 등록 |
| `src-tauri/permissions/` / `src-tauri/capabilities/` | 명령 권한과 창별 허용 범위 |
| `.github/workflows/` / `scripts/` | CI·릴리즈 / 검증·관리 스크립트. Windows·macOS Rust 검사는 `ci-cross-platform.yml`(릴리즈 preflight는 아니며, `scripts/push-release.cjs`가 태그 푸시 전에 Windows 결과를 확인) |

## 변경 시 알아야 할 연결 관계

### Tauri 명령과 작업 큐

- 재시작 때 남은 대기·실행 작업은 `Failed`로 복원하고 자동 실행하지 않습니다. 취소 여부는 정해진 문구로만 판별합니다(`"cancel"` 부분 문자열 금지). 삭제 재시도는 실행기와 같은 대상 순서로 완료분을 건너뜁니다.
- 직접 `invoke()` 호출은 `src/hooks/tauriCommands/`에 둡니다. 컴포넌트와 일반 훅은 `useFileSystem()`을 사용합니다.
- [jobCommands.ts](src/hooks/tauriCommands/jobCommands.ts)가 프런트엔드 작업 payload를 Rust의 필드 이름으로 변환합니다. UI 타입만 보고 IPC 필드 이름을 추정하지 않습니다.
- [useJobQueue.ts](src/hooks/useJobQueue.ts)가 작업 복원과 `job-updated` 이벤트를 처리합니다. 삭제 결과는 패널에서 제거한 뒤 갱신하고, 복사·이동 등은 영향 받은 디렉터리를 갱신합니다.
- 진행 UI는 `ProgressDialog`, 작업 이력은 `JobCenterDialog`, 짧은 결과는 `toastStore`와 `ToastViewport`가 담당합니다.

### 패널과 파일 경로

- [panelHelpers.ts](src/utils/panelHelpers.ts)의 `syncPanelWithActiveTab`이 활성 탭과 패널 상단 상태를 맞춥니다.
- 파일 작업 뒤 갱신은 [panelRefresh.ts](src/store/panelRefresh.ts)의 공통 함수를 사용합니다. 같은 폴더를 보는 반대 패널과 확장된 하위 폴더도 고려해야 합니다.
- 이전에 읽은 Zustand 객체로 최신 상태를 덮어쓰지 않도록 주의합니다. 중간에 동기 action을 호출한 뒤 오래된 snapshot을 저장하는 패턴을 피합니다.
- 커서 대상은 `files[cursorIndex]`로 읽지 않습니다. `cursorIndex`는 화면 행(필터·펼친 하위 포함) 기준이므로 [cursorEntry.ts](src/store/cursorEntry.ts)의 `getCursorEntry`를 사용합니다. 복사·이동은 중첩 선택을 합치고, 삭제 대상은 확인창을 열 때 고정합니다.
- 패널 `files`에는 루트 항목만 있습니다. 확장된 하위 항목은 [fileEntryElement.ts](src/components/panel/fileEntryElement.ts)의 `data-entry-*` 정보와 [usePanelContextMenu.ts](src/components/panel/usePanelContextMenu.ts)의 처리 경로를 확인합니다.
- [syncExecution.ts](src/features/syncExecution.ts)는 상대 경로를 유지해 대상 경로를 만들고, 폴더 전체 작업에 포함되는 자식 작업을 제외합니다.
  - **종류 불일치:** 파일·폴더가 엇갈린 항목(`isKindMismatch`)은 화면·일괄 방향 지정·실행에서 모두 제외합니다. 종류가 엇갈린 항목의 하위 항목은 결과에서 뺍니다.
  - **읽지 못한 경로:** 비교에서 읽지 못한 경로(깨진 링크, 권한 없음)는 [sync_commands.rs](src-tauri/src/commands/sync_commands.rs)가 양쪽 결과에서 빼고 `skipped`로 알립니다. 그 항목을 품은 한쪽 전용 폴더는 통째 복사 대신 읽을 수 있는 하위 항목을 개별로 보여줍니다. 한쪽만 있는 것으로 보여 덮어쓰지 않게 하기 위해서입니다.
  - **대소문자·NFC/NFD:** 대소문자·NFC/NFD만 다른 이름은 파일시스템이 같은 항목으로 보면 한 행으로 짝짓고, 한쪽에만 있는 항목은 덮어쓰기 없이 복사합니다.

- 앱 밖에서 끌어온 파일은 `dragDropEnabled` 때문에 DOM drop이 아니라 [useTauriFileDrop.ts](src/components/panel/drag/useTauriFileDrop.ts)의 Tauri 이벤트로 받습니다.
- 전역 단축키는 window **캡처 단계**에서 받으므로 입력창의 `stopPropagation`으로 막히지 않습니다. [PathInput](src/components/panel/PathInput.tsx)처럼 키를 직접 처리하는 입력은 `data-path-input`으로 [keyboardShortcuts.ts](src/hooks/keyboardShortcuts.ts)에서 건너뜁니다.
- 대화상자가 Escape 닫기를 막으려면 `onEscapeKeyDown`에서 `preventDefault`합니다. 전역 처리기([keyboardShortcuts.ts](src/hooks/keyboardShortcuts.ts))는 처리된 Escape를 건너뜁니다.

### 파일 내용 비교

- [fileCompare.ts](src/features/fileCompare.ts)가 대상 선택(`resolveCompareTargets`), 줄 단위 diff(Myers, 의존성 없음), 행 구성을 맡고 [FileCompareDialog](src/components/dialogs/FileCompareDialog.tsx)가 표시합니다. 파일은 새 Rust 명령 없이 `read_file_content`(5MB 상한, 민감 경로 차단)로 읽고, 바이너리·큰 파일은 `compute_checksums`(SHA-256)로 대신 비교합니다. 이 읽기 경로의 제한을 우회하지 않습니다.

### 검색

- [search_commands.rs](src-tauri/src/commands/search_commands.rs)의 `search_files`는 검색이 끝나기 전에 반환합니다. 종료는 `Finished` 이벤트로만 알 수 있고, 취소용 `CancelGuard`는 검색 스레드가 끝까지 갖고 있어야 합니다. 취소 등록은 체크섬·중복 파일 찾기와 공유합니다.
- 내용 검색(`scope: "content"`)은 [preview.rs](src-tauri/src/commands/fs/metadata/preview.rs)의 `read_searchable_text`로만 읽어 미리보기와 같은 5MB 상한과 민감 경로 차단을 지킵니다. 일반 파일만 열고(링크·파이프 제외), 클라우드 폴더와 내려받지 않은 파일은 읽지 않습니다. 건너뛴 항목은 개수로 알립니다.

### 중복 파일 찾기

- [duplicates.rs](src-tauri/src/commands/fs/duplicates.rs)가 크기 → 앞 64KB 해시 → 전체 SHA-256 순서로 후보를 좁히는 읽기 전용 명령입니다. 취소·job_id 등록은 체크섬의 `CancelGuard`·`request_cancel`을 공유합니다. 심볼릭 링크·다른 볼륨·CloudStorage/iCloud 폴더는 따라가지 않고, unix에서는 하드링크를 한 파일로 취급합니다.
- [DuplicateFinderDialog](src/components/dialogs/duplicates/DuplicateFinderDialog.tsx)는 삭제를 새로 구현하지 않고 기존 휴지통 삭제 작업(`submitJob`, `permanent: false`)만 씁니다. 영구 삭제를 추가하지 않습니다. 그룹마다 최소 한 파일을 남기는 규칙은 [duplicateSelection.ts](src/features/duplicateSelection.ts)에 있고, UI 차단과 별도로 삭제 경로 계산에서도 한 번 더 지킵니다.

### 영속화와 복구

- 설정, 패널, 크기 캐시 등 상태를 바꿀 때는 해당 store의 저장 형식·복원·이전 버전 데이터 처리도 확인합니다.
- 디렉터리 크기는 `exact`·`limited`·`partial`·`estimated`와 stale 여부를 구분합니다. 권한으로 못 읽은 항목은 재시도를 반복하는 `partial` 대신 하한값인 `limited`로 취급합니다. `limited`의 재검증 기준은 `exact`와 같습니다. 하위 폴더의 정확한 값이 달라지면 조상은 표시 값·상태를 유지한 채 stale로만 표시합니다(디스크 캐시에는 estimated로 저장). CloudStorage 등의 자동 정확 계산 제한을 유지합니다.
- 크기 캐시는 localStorage가 아니라 Rust의 앱 데이터 폴더 `size-cache-v1.json`에 보관합니다([size_cache.rs](src-tauri/src/commands/fs/metadata/size_cache.rs)). 오래된 exact·limited 값은 estimated/stale로 복원합니다.
- 백그라운드 크기 계산의 갱신은 [sizeUpdateBatch.ts](src/store/sizeUpdateBatch.ts)가 잠깐 모아 한 번에 반영합니다. 순서가 중요한 무효화·stale 처리는 모아 둔 갱신을 먼저 반영하며, 새 크기 갱신 action은 캐시를 `copyForWrite`로 복사합니다.
- 크기 스캔은 경로별로 공유하며 마지막 요청자가 취소할 때 중단합니다([shared_scan.rs](src-tauri/src/commands/fs/metadata/dir_size/shared_scan.rs)). 하위 폴더 결과를 캐시에 반영할 때 더 최근의 정확 계산을 덮어쓰지 않습니다.
- 크기 계산은 sparse 파일의 할당 크기 예외와 하드링크 중복 제거를 유지하며 symlink·reparse point·다른 볼륨·macOS 데이터 firmlink로 내려가지 않습니다. 전용 rayon 풀, 네트워크 단일 스레드, 진행 이벤트 제한과 macOS bulk 조회의 기준은 [dir_size](src-tauri/src/commands/fs/metadata/dir_size)를 확인합니다. `unsafe` bulk 처리는 `bulk_listing.rs`에 둡니다.
- 스캔 도중 바뀐 경로의 크기 결과는 디스크 캐시에 저장하지 않습니다. 감시 해제 실패는 감시 동기화를 중단시키지 않습니다.
- 감시는 패널이 떠난 최근 경로도 포함합니다. 감시 범위 밖의 검증 표시를 지우고 외부 변경으로 stale이 된 값은 디스크 캐시에서도 낮춰 이전 값이 정확한 값으로 되살아나지 않게 합니다.
- 창 상태는 Tauri window-state 플러그인이 복원합니다. macOS 잠자기 후 렌더러 복구는 [useRendererRecovery.ts](src/hooks/useRendererRecovery.ts)가 담당합니다. 시간 설정은 문서에 복제하지 않고 코드 상수를 확인합니다.

### 문서 미리보기와 플랫폼 경계

- PDF·PPTX는 [PagedPreviewLayout](src/components/dialogs/preview/paged/PagedPreviewLayout.tsx)을 공유합니다. PDF 리소스는 [Vite 플러그인](scripts/vitePdfjsResources.mjs)이 같은 출처로 제공하며, `useWasm: false`를 유지해 CSP를 넓히지 않습니다. 파일 읽기·해석 실패 시 기존 대체 보기 경로를 보존합니다.
- PPTX HTML은 파일에서 온 내용이므로 스크립트 없는 sandbox iframe에서만 표시합니다. Worker의 Blob은 화면 쪽에서 객체 URL로 다시 만들고 닫을 때 해제합니다. 좌표·겹침·이미지 자르기와 미지원 형식 처리는 [pptx](src/components/dialogs/preview/pptx)를 확인합니다.
- XLSX는 [xlsxRenderer.ts](src/components/dialogs/preview/quickPreviewRenderers/xlsxRenderer.ts)의 무압축 재포장을 유지합니다. 이를 빼면 fflate의 blob Worker가 CSP에 막혀 미리보기가 멈출 수 있습니다. 해결을 위해 CSP를 넓히지 않습니다.
- SQLite 미리보기는 read-only이며 민감 경로 차단을 유지합니다.
- 배포용 압축은 일반 압축과 같은 명령·작업에 `distribution` 표시만 더합니다(저장된 이전 작업은 false). 제외 이름은 [distribution.rs](src-tauri/src/commands/fs/archive/distribution.rs) 한곳에 두며, zip의 `-x` 패턴과 진행률 항목 수가 같은 목록을 씁니다. 배포용만 [portable_names.rs](src-tauri/src/commands/fs/archive/portable_names.rs)가 ZIP 속 이름을 UTF-8 표시·한글 NFC로 다시 씁니다(원본 이름은 NFD 그대로 두는 파일명 정책과 별개).
- ZIP 선택 해제([extract_selected.rs](src-tauri/src/commands/fs/archive/extract_selected.rs))는 외부 도구 없이 새 폴더에만 풀고 `create_new`로 덮어쓰기를 막습니다. 선택 항목은 미리보기 `entries`의 순번(=ZIP 순번)과 이름으로 넘기므로 미리보기 목록을 거르거나 재정렬해 반환하지 않습니다.
- 자체 업데이트([update.rs](src-tauri/src/commands/system/update.rs))는 이 저장소의 GitHub 릴리스 자산 URL만 받습니다. macOS는 실행 중인 앱과 같은 개발자 팀의 서명을 확인하지 못하면 교체하지 않습니다. 이 확인들을 완화하지 않습니다.
- Windows 명령 실행은 확장 경로 접두어를 제거하고 `current_dir`와 `raw_arg`를 사용합니다([shell.rs](src-tauri/src/commands/system/launch/shell.rs)). 인용된 `cd` 문자열로 바꾸지 않습니다. CMD의 UNC 작업 폴더 제한도 고려합니다.
- [transferSpaceCheck.ts](src/features/transferSpaceCheck.ts)는 복사·이동·검색 결과·동기화 전 공간 부족을 경고합니다. 사용자가 계속할 수 있는 경고이며, 드래그 경고 중에는 패널 단축키도 막습니다. 같은 볼륨 이동은 제외하고, 확인 오류·미확인 공간은 작업을 막지 않습니다.

기능을 바꿀 때는 해당 설계나 연결 관계가 바뀌는 경우에만 이 문서를 갱신합니다. 매번 바뀌는 작업 목록과 검사 결과는 `TASKS.md`에 기록합니다.
