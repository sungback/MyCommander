# 백엔드 연결 관계 (`src-tauri/`)

공통 설계 정책은 [CLAUDE.md](../CLAUDE.md), 작업 규칙은 [AGENTS.md](../AGENTS.md)를 따릅니다. 화면·상태 쪽 연결 관계는 [src/CLAUDE.md](../src/CLAUDE.md)에 있습니다.

## Tauri 명령과 작업 큐

- 재시작 때 남은 대기·실행 작업은 `Failed`로 복원하고 자동 실행하지 않습니다. 취소 여부는 정해진 문구로만 판별합니다(`"cancel"` 부분 문자열 금지). 삭제 재시도는 실행기와 같은 대상 순서로 완료분을 건너뜁니다.

## 검색

- [search_commands.rs](src/commands/search_commands.rs)의 `search_files`는 검색이 끝나기 전에 반환합니다. 종료는 `Finished` 이벤트로만 알 수 있고, 취소용 `CancelGuard`는 검색 스레드가 끝까지 갖고 있어야 합니다. 취소 등록은 체크섬·중복 파일 찾기와 공유합니다.
- 내용 검색(`scope: "content"`)은 [preview.rs](src/commands/fs/metadata/preview.rs)의 `read_searchable_text`로만 읽어 미리보기와 같은 5MB 상한과 민감 경로 차단을 지킵니다. 일반 파일만 열고(링크·파이프 제외), 클라우드 폴더와 내려받지 않은 파일은 읽지 않습니다. 건너뛴 항목은 개수로 알립니다. 옵션(`exclude_dependency_dirs`, 화면 기본값은 내용 검색만 켜짐)으로 모든 검색 범위에서 `node_modules`와 `Cargo.toml`·`pom.xml` 옆의 `target`을 건너뛰며, 직접 고른 시작 폴더에는 적용하지 않습니다.
- 내용 검색의 파일 읽기는 [content.rs](src/commands/search_commands/content.rs)가 묶음 단위로 병렬 처리하고 순회 순서대로 반영합니다(네트워크 드라이브는 하나씩). 속도 측정은 `search_commands_tests.rs`의 `bench_content_search`(`#[ignore]`)를 씁니다.

## 중복 파일 찾기

- [duplicates.rs](src/commands/fs/duplicates.rs)가 크기 → 앞 64KB 해시 → 전체 SHA-256 순서로 후보를 좁히는 읽기 전용 명령입니다. 취소·job_id 등록은 체크섬의 `CancelGuard`·`request_cancel`을 공유합니다. 심볼릭 링크·다른 볼륨·CloudStorage/iCloud 폴더는 따라가지 않고, unix에서는 하드링크를 한 파일로 취급합니다.

## 영속화와 복구

- 크기 캐시는 localStorage가 아니라 Rust의 앱 데이터 폴더 `size-cache-v1.json`에 보관합니다([size_cache.rs](src/commands/fs/metadata/size_cache.rs)). 오래된 exact·limited 값은 estimated/stale로 복원합니다.
- 크기 스캔은 경로별로 공유하며 마지막 요청자가 취소할 때 중단합니다([shared_scan.rs](src/commands/fs/metadata/dir_size/shared_scan.rs)). 하위 폴더 결과를 캐시에 반영할 때 더 최근의 정확 계산을 덮어쓰지 않습니다.
- 크기 계산은 sparse 파일의 할당 크기 예외와 하드링크 중복 제거를 유지하며 symlink·reparse point·다른 볼륨·macOS 데이터 firmlink로 내려가지 않습니다. 전용 rayon 풀, 네트워크 단일 스레드, 진행 이벤트 제한과 macOS bulk 조회의 기준은 [dir_size](src/commands/fs/metadata/dir_size)를 확인합니다. `unsafe` bulk 처리는 `bulk_listing.rs`에 둡니다.
- 스캔 도중 바뀐 경로의 크기 결과는 디스크 캐시에 저장하지 않습니다. 감시 해제 실패는 감시 동기화를 중단시키지 않습니다.

## 문서 미리보기와 플랫폼 경계

- SQLite 미리보기는 read-only이며 민감 경로 차단을 유지합니다.
- 배포용 압축은 일반 압축과 같은 명령·작업에 `distribution` 표시만 더합니다(저장된 이전 작업은 false). 제외 이름은 [distribution.rs](src/commands/fs/archive/distribution.rs) 한곳에 두며, zip의 `-x` 패턴과 진행률 항목 수가 같은 목록을 씁니다. 배포용만 [portable_names.rs](src/commands/fs/archive/portable_names.rs)가 ZIP 속 이름을 UTF-8 표시·한글 NFC로 다시 씁니다(원본 이름은 NFD 그대로 두는 파일명 정책과 별개).
- ZIP 선택 해제([extract_selected.rs](src/commands/fs/archive/extract_selected.rs))는 외부 도구 없이 새 폴더에만 풀고 `create_new`로 덮어쓰기를 막습니다. 선택 항목은 미리보기 `entries`의 순번(=ZIP 순번)과 이름으로 넘기므로 미리보기 목록을 거르거나 재정렬해 반환하지 않습니다.
- 자체 업데이트([update.rs](src/commands/system/update.rs))는 이 저장소의 GitHub 릴리스 자산 URL만 받습니다. macOS는 실행 중인 앱과 같은 개발자 팀의 서명을 확인하지 못하면 교체하지 않습니다. 이 확인들을 완화하지 않습니다.
- Windows 명령 실행은 확장 경로 접두어를 제거하고 `current_dir`와 `raw_arg`를 사용합니다([shell.rs](src/commands/system/launch/shell.rs)). 인용된 `cd` 문자열로 바꾸지 않습니다. CMD의 UNC 작업 폴더 제한도 고려합니다.
