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
- **덮어쓰기:** 복사·이동의 폴더 덮어쓰기는 합칩니다. 대상에만 있는 파일을 지우지 않습니다. 파일 덮어쓰기 복사는 임시 파일을 거치고, 덮어쓰기 이동은 되돌리기에 등록하지 않습니다. unix의 복사는 폴더 링크를 따라가지 않고 링크로 만들며, 덮어쓰기여도 실제 폴더를 링크로 바꾸지 않습니다. 같은 이름의 원본 여러 개를 덮어쓰거나 원본을 품은 폴더에 덮어쓰는 작업은 거부합니다.
  - **볼륨 간 이동 실패:** 새 복사본을 대상에 놓은 뒤 원본 삭제가 실패하면 부분 완료로 보고합니다. 덮어쓰기 전에 옮겨 둔 기존 대상은 보존하고 그 경로를 오류에 표시합니다.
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

영역별 문서에 있습니다. 해당 폴더의 코드를 수정하기 전에 읽습니다. Claude Code는 그 폴더의 파일을 읽을 때 자동으로 불러옵니다.

| 문서 | 내용 |
|---|---|
| [src/CLAUDE.md](src/CLAUDE.md) | 작업 큐 화면 연결, 패널·파일 경로, 동기화, 파일 비교, 크기 표시 상태, 미리보기, 공간 확인 |
| [src-tauri/CLAUDE.md](src-tauri/CLAUDE.md) | 작업 복원, 검색, 중복 찾기, 크기 스캔·캐시, 압축, 업데이트, Windows 명령 실행 |

기능을 바꿀 때는 해당 설계나 연결 관계가 바뀌는 경우에만 이 문서나 영역별 문서를 갱신합니다. 매번 바뀌는 작업 목록과 검사 결과는 `TASKS.md`에 기록합니다.
