# MyCommander

[English](README.md) | **한국어**

Tauri v2 + React 19 + TypeScript + Rust로 만든 듀얼 패널 데스크톱 파일 매니저입니다.

![MyCommander](public/screenshot.png)

## 주요 기능

- 좌우 패널, 탭, 탐색 이력, 즐겨찾기, 최근·자주 쓰는 위치
- 파일·폴더 생성, 복사, 이동, 삭제, 일괄 이름 변경, ZIP 생성·해제
- 고급 검색, 현재 폴더 필터, brief / detailed 보기, Git 상태 표시
- 빠른 미리보기: 이미지·비디오·PDF·텍스트·Markdown·HTML·Excel·SQLite·Word·Jupyter Notebook·PowerPoint·HWPX
- 폴더 비교·동기화, 디렉터리 크기 추정·정확 계산·캐시
- `.dmg` 더블클릭 마운트와 드라이브 막대의 ⏏ 버튼 추출(macOS), 패널 간·앱 외부 드래그 드롭, Command Palette, 마지막 이름 변경·일괄 이름 변경·이동 Undo (Cmd/Ctrl+Z)
- 글꼴·패널 비율·창 크기 설정, 자동 테마, 창 상태 복원

## 개발 환경과 실행

- Node.js 22 계열 최신 버전과 npm. CI도 Node.js 22를 사용합니다.
- Rust stable
- macOS·Linux에서 전체 검사를 실행하려면 Python 3이 필요합니다.
- macOS: Xcode Command Line Tools
- Windows: Visual Studio C++ Build Tools
- Linux: WebKitGTK 등 Tauri v2 빌드 의존성

저장소 루트에서 실행합니다.

```bash
npm ci
npx lefthook install
npm run tauri dev
```

`npm ci`는 저장된 `package-lock.json`에 맞춰 설치합니다. 의존성을 바꿀 때는 `npm install`을 사용하고 lockfile 변경도 검토합니다.

브라우저에서 화면만 확인하려면 `npm run dev`를 사용합니다. 기본 주소는 `http://127.0.0.1:1420`이며, 실제 파일 작업 등 Tauri 기능은 데스크톱 앱에서 확인해야 합니다.

## 기본 사용법

| 키 | 동작 |
|---|---|
| `Tab` | 활성 패널 전환 |
| `F2` | 선택 항목(없으면 커서 항목) 이름 바꾸기 |
| `F3` / `F4` | 보기 / 편집 |
| `Shift+F4` / `F7` | 새 파일 / 새 폴더 |
| `F5` / `F6` / `F8` | 복사 / 이동 / 삭제(휴지통) |
| `Shift+F8` | 영구 삭제(확인창 후 휴지통을 거치지 않고 삭제) |
| `F11` | 폴더 동기화 |
| `Cmd/Ctrl+F` | 검색 |
| `Cmd/Ctrl+Shift+P` | Command Palette |
| `Cmd/Ctrl+Shift+N` | 선택 항목(없으면 커서 항목)의 파일명을 NFC로 변환 |
| `Cmd/Ctrl+F1` / `Cmd/Ctrl+F2` | brief / detailed 보기 |
| `/` | 현재 폴더 필터 |
| `Space` | 선택한 디렉터리 크기 계산 시작·취소 |
| `Alt+Num+` / `Num /` | 같은 확장자 전체 선택 / 저장한 선택 복원 |
| `Cmd/Ctrl+C` / `X` / `V` | 복사 / 잘라내기 / 붙여넣기(클립보드) |
| `Cmd/Ctrl+Z` | 마지막 이름 변경·이동 되돌리기 |
| `Cmd/Ctrl+Shift+G` | 경로 직접 입력(`~`·붙여넣기, 주소 표시줄 빈 곳 클릭도 가능). 입력 중 `Tab`은 폴더 이름 자동완성 |
| `Cmd/Ctrl+Shift+C` | 현재 경로 복사 |
| `Cmd/Ctrl+Shift+M` | 반대 패널을 현재 경로로 맞추기 |
| `Cmd/Ctrl+Shift+S` / `D` / `I` | 패턴으로 선택 / 선택 해제 / 선택 반전 |
| `Cmd/Ctrl+U` | 좌우 패널 교체 |
| `Cmd/Ctrl+D` | 현재 폴더를 즐겨찾기에 추가 |
| `Cmd/Ctrl+I` | 파일 정보 |
| `Cmd/Ctrl+L` | 양쪽 패널의 폴더 크기 계산 |
| `Alt+←` / `Alt+→` | 뒤로 / 앞으로 |
| `Num +` / `Num -` / `Num *` | 패턴으로 선택 / 선택 해제 / 선택 반전 |

파일 > 체크섬 생성…/확인…(CRC32·MD5·SHA-1·SHA-256, `.md5`·`.sha1`·`.sha256`·`.sfv`)도 Command Palette에서 쓸 수 있습니다.

Command Palette의 Find Duplicate Files...는 활성 패널 폴더(하위 폴더 포함)에서 내용이 같은 파일을 찾습니다. 크기 → 앞 64KB → 전체 SHA-256 순서로 후보를 좁혀 중복일 가능성이 있는 파일만 끝까지 읽습니다. 빈 파일, 1KB 미만 파일(기준 변경 가능), 심볼릭 링크, 하드링크, 다른 볼륨, 숨김 파일(선택), 클라우드 폴더(CloudStorage·iCloud)는 건너뜁니다. 표시한 파일은 휴지통으로만 보낼 수 있고(영구 삭제 없음), 각 그룹에서 최소 한 파일은 항상 남습니다.

Command Palette의 Compare File Contents는 양쪽 패널의 커서 파일(또는 활성 패널에서 고른 파일 두 개)의 내용을 줄 단위로 나란히 비교합니다. 읽기 전용이며 줄바꿈 형식(CRLF/LF) 차이는 무시하고, 같은 줄은 변경 앞뒤 3줄만 남기고 접습니다. 5MB를 넘거나 바이너리인 파일은 SHA-256으로 같은지만 확인하고, 줄 단위 차이가 너무 많으면 비교를 생략합니다.

파일 정보 대화상자의 Edit Attributes(또는 Command Palette의 Edit File Attributes)에서 선택한 항목의 수정 시간과 읽기 전용 표시를 바꿀 수 있습니다. 항목 자체만 바꾸며 폴더 안으로 전파하지 않고, 폴더의 수정 시간 변경은 macOS·Linux에서만 됩니다. 심볼릭 링크는 바꿀 수 없습니다.

명령 > 선택 도구 메뉴(와 Command Palette)에서 선택 저장·복원, 선택을 파일로 저장·불러오기, 선택 항목의 이름·경로·세부정보 클립보드 복사를 쓸 수 있습니다.

PDF·PPTX 미리보기는 왼쪽 썸네일과 현재 페이지를 표시합니다. 화살표·PageUp/PageDown으로 넘기고 Home/End로 처음·끝으로 이동합니다. PPTX의 차트·동영상·일부 이미지는 자리 표시로 보이며, 도구 줄에서 텍스트 보기로 전환할 수 있습니다.

우클릭 메뉴의 "배포용 압축"(Command Palette의 Create Distribution ZIP)은 받는 사람에게 필요 없는 항목을 빼고 압축합니다. 원본은 바뀌지 않습니다. 빼는 이름은 `.git`, `.venv`, `node_modules`, `__pycache__`, `.ipynb_checkpoints`, `.DS_Store`, `Thumbs.db`, `._*`, `.env`, `.env.local`, `.env.development`, `.env.production`, `.env.test`, `.env.*.local`이며 `.env.example`은 담습니다. 그 밖의 파일에 적힌 비밀번호나 API 키는 걸러내지 않습니다. 배포용 ZIP은 Windows에서도 읽을 수 있게 이름을 UTF-8로 표시하고 분해된 한글(NFD)은 합쳐서 저장합니다. 파일 내용과 원본 이름은 바꾸지 않습니다.

ZIP 미리보기에서 파일·폴더를 체크하고 "반대 패널에 풀기"를 누르면, 반대 패널에 압축 파일 이름의 새 폴더(있으면 `이름 2`)를 만들어 ZIP 안의 구조대로 고른 항목만 풉니다. 기존 파일은 덮어쓰지 않으며, 선택한 항목에 심볼릭 링크가 있으면 풀지 않고 오류를 표시합니다. 풀린 파일의 수정 시간은 푼 시각이 됩니다.

폴더 크기는 기호 없음(정확), `≥`(접근 불가 항목을 뺀 하한값), `+`(계산 중·일부 읽기 실패), `~`(추정), `-`(미확인)로 구분합니다. 계산하면 하위 두 단계 폴더의 크기도 저장합니다. 1024 단위의 겉보기 크기를 표시하므로 Finder의 디스크 사용량과 다를 수 있으며, 다른 볼륨과 symlink 대상은 합계에서 제외합니다.

폴더 동기화에서 수정 시간이 같고 크기가 다른 파일은 `Different`로 표시하며 방향을 직접 골라야 합니다. `All →`/`All ←`는 방향이 `skip`인 차이 항목에만 적용합니다. 같은 경로가 한쪽은 파일, 다른 쪽은 폴더(`Type Mismatch`)면 동기화하지 않습니다.

덮어쓸 파일의 원본이나 대상이 비교 뒤 바뀐 것으로 확인되면 해당 항목을 건너뜁니다. 다른 항목은 계속 처리하며, 건너뛴 파일은 결과의 안내에 따라 폴더를 다시 비교한 뒤 동기화할 수 있습니다.

검색은 정규식, 숨김 파일, 파일 유형, 확장자, 크기, 수정일 조건을 지원합니다. 검색 결과에서도 복사·이동·삭제할 수 있습니다. 진행 중인 검색은 Cancel로 멈출 수 있고, 그때까지 찾은 결과는 남습니다.

검색 범위를 File contents로 바꾸면 텍스트 파일(코드, Markdown, CSV, 노트북 등)의 내용을 줄 단위로 찾아 파일마다 처음 일치한 줄을 보여 줍니다. 이때 `*`와 `?`는 와일드카드가 아니라 글자 그대로 찾습니다. 5MB를 넘는 파일, 바이너리와 PDF·Office·HWPX 문서, 읽을 수 없거나 보호된 파일, 클라우드 폴더(CloudStorage·iCloud)와 내려받지 않은 파일은 찾지 않고 건너뛴 개수를 표시합니다. 심볼릭 링크도 따라가지 않습니다. 기본으로 `node_modules` 폴더와, `Cargo.toml`·`pom.xml` 옆의 `target` 폴더는 건너뛰고 개수를 표시합니다. Advanced의 "Skip node_modules and target folders"를 끄면 함께 검색합니다. 이 옵션은 파일 이름·경로 검색에서도 켤 수 있으며, 그때는 기본이 꺼짐입니다. 노트북(`.ipynb`)은 저장된 JSON의 줄 번호로 표시합니다.

드래그 드롭은 다음과 같이 동작합니다.

- 반대 패널이나 앱 밖에서 드롭하면 대상 폴더로 복사합니다.
- 같은 패널에서는 파일을 복사하고, 폴더만 선택한 경우에는 이동합니다.
- 이름이 겹치면 확인 다이얼로그에서 처리 방법을 선택합니다.

짧은 결과는 토스트로, 긴 작업은 진행 다이얼로그로 표시합니다. 작업 센터에서 작업 이력·실패 내역을 확인하고 재시도할 수 있습니다. 파일 작업 후 같은 폴더를 보는 양쪽 패널이 함께 갱신됩니다.

## 개발 명령

| 용도 | 명령 |
|---|---|
| 앱 개발 모드 | `npm run tauri dev` |
| 화면 개발 서버 | `npm run dev` |
| 타입 검사 | `npm run typecheck` |
| 린트 | `npm run lint` |
| 관련 프런트엔드 테스트 | `npm run test -- <테스트 파일 또는 이름>` |
| 프런트엔드 전체 검사 | `npm run verify:frontend` |
| Rust 전체 검사 | `npm run verify:rust` |
| Tauri 명령·권한·프런트 호출 이름 검사 | `npm run verify:tauri-commands` |
| 전체 검사 | `npm run verify` |
| 릴리즈 검사와 macOS 앱 빌드 | `npm run verify:release` |

변경 범위별 검사 기준과 Git 훅의 실제 동작은 [AGENTS.md](AGENTS.md#검증)에 정리되어 있습니다.

## CI와 릴리즈 캐시

[CI](.github/workflows/ci.yml)와 로컬 `npm run verify`는 같은 프런트엔드·도구 검사 명령을 실행합니다. `npm run verify:frontend-tests`는 타입·린트·테스트와 [커버리지 기준](vitest.config.ts)을 확인합니다. `npm run verify:tooling`은 Tauri 등록·권한과 릴리즈 도구를 확인하고, macOS·Linux에서 [Linux 의존성 설치](scripts/install-linux-tauri-deps.sh)의 재시도를 오프라인으로 검사합니다. Windows 네이티브 환경에서는 이 설치 테스트만 건너뛰며, WSL에서 실행할 수 있습니다.

[CI (Windows/macOS)](.github/workflows/ci-cross-platform.yml)는 `main` 푸시와 PR에서 Windows·macOS의 Rust Clippy와 테스트를 실행합니다(Windows는 lib 테스트만). [E2E](.github/workflows/e2e.yml)는 관련 파일이 `main`에 푸시되면 macOS에서 앱 시작·복사·테스트 파일 삭제를 확인합니다. 관련 PR과 수동 실행은 전체 E2E를 실행하며, 로컬 명령은 `npm run test:e2e`입니다. E2E 결과는 릴리즈 공개 조건에 포함되지 않습니다.

[Prepare Release Cache](.github/workflows/release-cache.yml)는 Rust 코드·의존성·빌드 설정을 main에 올릴 때 세 운영체제의 릴리즈 의존성을 미리 컴파일해 캐시만 준비합니다(문서만 바꾸면 실행하지 않음, Actions에서 수동 실행 가능). 릴리즈는 [공통 Rust 설정](.github/actions/setup-release-rust/action.yml)으로 이 캐시를 재사용하며, GitHub가 태그 간 캐시 공유를 제한하므로 새 의존성이 있으면 해당 main 실행이 성공한 뒤 릴리즈 태그를 푸시합니다.

## 빌드와 릴리즈

로컬 앱 패키지는 `npm run tauri build`로 빌드합니다. 결과는 `src-tauri/target/release/bundle/`에 생성됩니다.

릴리즈는 기능 변경 커밋과 버전 변경 커밋을 분리하고, 커밋·태그·푸시는 사용자 승인 범위 안에서 수행합니다.

1. 기능 변경을 검증하고 커밋합니다.
2. `npm version <patch|minor|major> --no-git-tag-version`으로 버전을 올립니다.
3. `npm run verify:release`로 버전 일치, 전체 검사, 앱 빌드를 확인합니다. 현재 이 명령은 `--bundles app`을 사용하므로 macOS에서 실행합니다.
4. `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `index.html`을 검토해 버전 커밋에 포함합니다. Cargo 실행으로 `src-tauri/Cargo.lock`의 앱 버전이 바뀌었다면 함께 포함합니다.
5. 버전 커밋에 annotated tag `v<version>`을 생성합니다. 기존 릴리즈 태그는 재사용하거나 이동하지 않습니다.
6. 대상 브랜치와 태그를 확인한 뒤 `npm run release:push`를 실행합니다(`gh` 로그인 필요). `main`을 푸시하고 해당 커밋의 Windows 검사가 성공한 경우에만 태그를 푸시합니다. 실패하거나 60분 안에 끝나지 않으면 태그를 올리지 않으며, 원인을 해결한 뒤 다시 실행합니다.

`version-sync.cjs`가 npm 버전을 Tauri 설정·창 제목, Cargo manifest, HTML 제목에 반영합니다. npm의 `version` 스크립트는 Tauri 설정·Cargo manifest·`index.html`을 자동으로 스테이징하므로, 버전 업데이트 후 `git diff --cached`도 확인해야 합니다.

GitHub 릴리즈는 `v*` 태그 푸시 또는 `main`이나 해당 태그에서의 수동 실행으로 시작됩니다. 원격에 이미 있는 버전 태그가 실행 대상 커밋을 가리키고, 해당 커밋의 `main` 푸시에서 Windows 검사가 통과해야 초안 생성과 빌드를 시작합니다. 공개 전에는 태그와 산출물을 다시 확인합니다. [릴리즈 워크플로](.github/workflows/release.yml) · [산출물 검사 스크립트](scripts/verify-release-assets.sh)

## 문제 해결

- **1420 포트 충돌:** `lsof -ti tcp:1420`으로 확인하고, 앱 개발 서버로 확인된 프로세스만 종료합니다.
- **Tauri 명령 권한 오류:** `npm run verify:tauri-commands`로 등록·permission·capability 연결을 확인합니다.
- **macOS 휴지통 이동 권한 오류:** 시스템 설정 → 개인정보 보호 및 보안에서 MyCommander의 파일 및 폴더 접근과 자동화의 Finder 권한을 확인합니다. 파일 자체의 권한도 확인해야 합니다.
- **macOS 잠자기 후 화면 고착:** 자동 복구 코드가 동작합니다. 반복되면 [useRendererRecovery.ts](src/hooks/useRendererRecovery.ts)를 확인합니다.
- **Windows에서 Git 표시 누락:** Git이 PATH에 있는지 확인합니다. Git이 없으면 상태 표시 없이 동작합니다.
- **Rust 산출물 용량 증가:** 실제 정리가 필요할 때만 `cargo clean --manifest-path src-tauri/Cargo.toml`을 실행합니다. 이후 다시 컴파일해야 합니다.

## 문서 안내

| 문서 | 내용 |
|---|---|
| [CLAUDE.md](CLAUDE.md) | 구현 구조와 유지해야 할 설계 정책 |
| [src/CLAUDE.md](src/CLAUDE.md) · [src-tauri/CLAUDE.md](src-tauri/CLAUDE.md) | 프런트엔드·백엔드의 코드 연결 관계 |
| [AGENTS.md](AGENTS.md) | 작업·질문·검증·커밋 규칙 |
| `TASKS.md`(로컬 전용, 저장소에 커밋하지 않음) | 진행 상황, 최근 검사 결과, 다음에 할 일 |
