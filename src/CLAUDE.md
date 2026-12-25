# 프런트엔드 연결 관계 (`src/`)

공통 설계 정책은 [CLAUDE.md](../CLAUDE.md), 작업 규칙은 [AGENTS.md](../AGENTS.md)를 따릅니다. Rust 쪽 연결 관계는 [src-tauri/CLAUDE.md](../src-tauri/CLAUDE.md)에 있습니다.

## Tauri 명령과 작업 큐

- 직접 `invoke()` 호출은 `src/hooks/tauriCommands/`에 둡니다. 컴포넌트와 일반 훅은 `useFileSystem()`을 사용합니다.
- [jobCommands.ts](hooks/tauriCommands/jobCommands.ts)가 프런트엔드 작업 payload를 Rust의 필드 이름으로 변환합니다. UI 타입만 보고 IPC 필드 이름을 추정하지 않습니다.
- [useJobQueue.ts](hooks/useJobQueue.ts)가 작업 복원과 `job-updated` 이벤트를 처리합니다. 삭제 결과는 패널에서 제거한 뒤 갱신하고, 복사·이동 등은 영향 받은 디렉터리를 갱신합니다.
- 진행 UI는 `ProgressDialog`, 작업 이력은 `JobCenterDialog`, 짧은 결과는 `toastStore`와 `ToastViewport`가 담당합니다.

## 패널과 파일 경로

- [panelHelpers.ts](utils/panelHelpers.ts)의 `syncPanelWithActiveTab`이 활성 탭과 패널 상단 상태를 맞춥니다.
- 파일 작업 뒤 갱신은 [panelRefresh.ts](store/panelRefresh.ts)의 공통 함수를 사용합니다. 같은 폴더를 보는 반대 패널과 확장된 하위 폴더도 고려해야 합니다.
- 이전에 읽은 Zustand 객체로 최신 상태를 덮어쓰지 않도록 주의합니다. 중간에 동기 action을 호출한 뒤 오래된 snapshot을 저장하는 패턴을 피합니다.
- 커서 대상은 `files[cursorIndex]`로 읽지 않습니다. `cursorIndex`는 화면 행(필터·펼친 하위 포함) 기준이므로 [cursorEntry.ts](store/cursorEntry.ts)의 `getCursorEntry`를 사용합니다. 복사·이동은 중첩 선택을 합치고, 삭제 대상은 확인창을 열 때 고정합니다.
- 패널 `files`에는 루트 항목만 있습니다. 확장된 하위 항목은 [fileEntryElement.ts](components/panel/fileEntryElement.ts)의 `data-entry-*` 정보와 [usePanelContextMenu.ts](components/panel/usePanelContextMenu.ts)의 처리 경로를 확인합니다.
- [syncExecution.ts](features/syncExecution.ts)는 상대 경로를 유지해 대상 경로를 만들고, 폴더 전체 작업에 포함되는 자식 작업을 제외합니다.
  - **종류 불일치:** 파일·폴더가 엇갈린 항목(`isKindMismatch`)은 화면·일괄 방향 지정·실행에서 모두 제외합니다. 종류가 엇갈린 항목의 하위 항목은 결과에서 뺍니다.
  - **읽지 못한 경로:** 비교에서 읽지 못한 경로(깨진 링크, 권한 없음)는 [sync_commands.rs](../src-tauri/src/commands/sync_commands.rs)가 양쪽 결과에서 빼고 `skipped`로 알립니다. 그 항목을 품은 한쪽 전용 폴더는 통째 복사 대신 읽을 수 있는 하위 항목을 개별로 보여줍니다. 한쪽만 있는 것으로 보여 덮어쓰지 않게 하기 위해서입니다.
  - **대소문자·NFC/NFD:** 대소문자·NFC/NFD만 다른 이름은 파일시스템이 같은 항목으로 보면 한 행으로 짝짓고, 한쪽에만 있는 항목은 덮어쓰기 없이 복사합니다.
  - **비교 뒤 변경:** 양쪽에 있던 파일은 비교 당시의 양쪽 경로와 메타데이터를 `copy_sync_file`로 보냅니다. Rust에서 임시 복사 전과 대상 교체 직전에 양쪽 파일을 확인하고, 바뀐 항목은 실패로 보고해 다시 비교할 수 있게 합니다.
- 앱 밖에서 끌어온 파일은 `dragDropEnabled` 때문에 DOM drop이 아니라 [useTauriFileDrop.ts](components/panel/drag/useTauriFileDrop.ts)의 Tauri 이벤트로 받습니다.
- 전역 단축키는 window **캡처 단계**에서 받으므로 입력창의 `stopPropagation`으로 막히지 않습니다. [PathInput](components/panel/PathInput.tsx)처럼 키를 직접 처리하는 입력은 `data-path-input`으로 [keyboardShortcuts.ts](hooks/keyboardShortcuts.ts)에서 건너뜁니다.
- 대화상자가 Escape 닫기를 막으려면 `onEscapeKeyDown`에서 `preventDefault`합니다. 전역 처리기([keyboardShortcuts.ts](hooks/keyboardShortcuts.ts))는 처리된 Escape를 건너뜁니다.

## 파일 내용 비교

- [fileCompare.ts](features/fileCompare.ts)가 대상 선택(`resolveCompareTargets`), 줄 단위 diff(Myers, 의존성 없음), 행 구성을 맡고 [FileCompareDialog](components/dialogs/FileCompareDialog.tsx)가 표시합니다. 파일은 새 Rust 명령 없이 `read_file_content`(5MB 상한, 민감 경로 차단)로 읽고, 바이너리·큰 파일은 `compute_checksums`(SHA-256)로 대신 비교합니다. 이 읽기 경로의 제한을 우회하지 않습니다.

## 중복 파일 찾기

- [DuplicateFinderDialog](components/dialogs/duplicates/DuplicateFinderDialog.tsx)는 삭제를 새로 구현하지 않고 기존 휴지통 삭제 작업(`submitJob`, `permanent: false`)만 씁니다. 영구 삭제를 추가하지 않습니다. 그룹마다 최소 한 파일을 남기는 규칙은 [duplicateSelection.ts](features/duplicateSelection.ts)에 있고, UI 차단과 별도로 삭제 경로 계산에서도 한 번 더 지킵니다.

## 영속화와 복구

- 설정, 패널, 크기 캐시 등 상태를 바꿀 때는 해당 store의 저장 형식·복원·이전 버전 데이터 처리도 확인합니다.
- 디렉터리 크기는 `exact`·`limited`·`partial`·`estimated`와 stale 여부를 구분합니다. 권한으로 못 읽은 항목은 재시도를 반복하는 `partial` 대신 하한값인 `limited`로 취급합니다. `limited`의 재검증 기준은 `exact`와 같습니다. 하위 폴더의 정확한 값이 달라지면 조상은 표시 값·상태를 유지한 채 stale로만 표시합니다(디스크 캐시에는 estimated로 저장). CloudStorage 등의 자동 정확 계산 제한을 유지합니다.
- 백그라운드 크기 계산의 갱신은 [sizeUpdateBatch.ts](store/sizeUpdateBatch.ts)가 잠깐 모아 한 번에 반영합니다. 순서가 중요한 무효화·stale 처리는 모아 둔 갱신을 먼저 반영하며, 새 크기 갱신 action은 캐시를 `copyForWrite`로 복사합니다.
- 감시는 패널이 떠난 최근 경로도 포함합니다. 감시 범위 밖의 검증 표시를 지우고 외부 변경으로 stale이 된 값은 디스크 캐시에서도 낮춰 이전 값이 정확한 값으로 되살아나지 않게 합니다.
- 창 상태는 Tauri window-state 플러그인이 복원합니다. macOS 잠자기 후 렌더러 복구는 [useRendererRecovery.ts](hooks/useRendererRecovery.ts)가 담당합니다. 시간 설정은 문서에 복제하지 않고 코드 상수를 확인합니다.

## 문서 미리보기와 플랫폼 경계

- PDF·PPTX는 [PagedPreviewLayout](components/dialogs/preview/paged/PagedPreviewLayout.tsx)을 공유합니다. PDF 리소스는 [Vite 플러그인](../scripts/vitePdfjsResources.mjs)이 같은 출처로 제공하며, `useWasm: false`를 유지해 CSP를 넓히지 않습니다. 파일 읽기·해석 실패 시 기존 대체 보기 경로를 보존합니다.
- PPTX HTML은 파일에서 온 내용이므로 스크립트 없는 sandbox iframe에서만 표시합니다. Worker의 Blob은 화면 쪽에서 객체 URL로 다시 만들고 닫을 때 해제합니다. 좌표·겹침·이미지 자르기와 미지원 형식 처리는 [pptx](components/dialogs/preview/pptx)를 확인합니다.
- XLSX는 [xlsxRenderer.ts](components/dialogs/preview/quickPreviewRenderers/xlsxRenderer.ts)의 무압축 재포장을 유지합니다. 이를 빼면 fflate의 blob Worker가 CSP에 막혀 미리보기가 멈출 수 있습니다. 해결을 위해 CSP를 넓히지 않습니다.
- [transferSpaceCheck.ts](features/transferSpaceCheck.ts)는 복사·이동·검색 결과·동기화 전 공간 부족을 경고합니다. 사용자가 계속할 수 있는 경고이며, 드래그 경고 중에는 패널 단축키도 막습니다. 같은 볼륨 이동은 제외하고, 확인 오류·미확인 공간은 작업을 막지 않습니다.
