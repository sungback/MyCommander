# MyCommander

**English** | [한국어](README-ko.md)

A dual-pane desktop file manager built with Tauri v2, React 19, TypeScript, and Rust.

![MyCommander](public/screenshot.png)

## Key features

- Two panels, tabs, navigation history, favorites, and recent and frequently used locations
- Create, copy, move, and delete files and folders, batch rename, and create and extract ZIP archives
- Advanced search, filter in the current folder, brief and detailed views, Git status display
- Quick preview: images, video, PDF, text, Markdown, HTML, Excel, SQLite, Word, Jupyter Notebook, PowerPoint, HWPX
- Folder comparison and synchronization, estimated and exact directory sizes with a cache
- Mount a `.dmg` with a double-click and eject it with the ⏏ button on the drive bar (macOS), drag and drop between panels and from outside the app, Command Palette, undo of the last rename, batch rename, or move (Cmd/Ctrl+Z)
- Font, panel ratio, and window size settings, automatic theme, window state restoration

## Development environment and running

- Node.js 22 (latest release of the 22 line) and npm. CI also uses Node.js 22.
- Rust stable
- Python 3 is required for full verification on macOS and Linux.
- macOS: Xcode Command Line Tools
- Windows: Visual Studio C++ Build Tools
- Linux: WebKitGTK and the other Tauri v2 build dependencies

Run from the repository root.

```bash
npm ci
npx lefthook install
npm run tauri dev
```

`npm ci` installs exactly what the committed `package-lock.json` describes. When you change dependencies, use `npm install` and review the lockfile changes as well.

To check the UI in a browser only, use `npm run dev`. The default address is `http://127.0.0.1:1420`; real file operations and other Tauri features have to be checked in the desktop app.

## Basic usage

| Key | Action |
|---|---|
| `Tab` | Switch the active panel |
| `F2` | Rename the selected item (the item under the cursor when nothing is selected) |
| `F3` / `F4` | View / Edit |
| `Shift+F4` / `F7` | New file / New folder |
| `F5` / `F6` / `F8` | Copy / Move / Delete (to the trash) |
| `Shift+F8` | Permanent delete (after a confirmation dialog, without going through the trash) |
| `F11` | Synchronize folders |
| `Cmd/Ctrl+F` | Search |
| `Cmd/Ctrl+Shift+P` | Command Palette |
| `Cmd/Ctrl+Shift+N` | Convert the file name of the selected item (the item under the cursor when nothing is selected) to NFC |
| `Cmd/Ctrl+F1` / `Cmd/Ctrl+F2` | Brief / detailed view |
| `/` | Filter in the current folder |
| `Space` | Start or cancel the size calculation of the selected directories |
| `Alt+Numpad +` / `Numpad /` | Select all items with the same extension / Restore the saved selection |
| `Cmd/Ctrl+C` / `X` / `V` | Copy / Cut / Paste (clipboard) |
| `Cmd/Ctrl+Z` | Undo the last rename or move |
| `Cmd/Ctrl+Shift+G` | Type or paste a path (`~` works; clicking empty address bar space also opens it); `Tab` completes folder names |
| `Cmd/Ctrl+Shift+C` | Copy the current path |
| `Cmd/Ctrl+Shift+M` | Set the other panel to the current path |
| `Cmd/Ctrl+Shift+S` / `D` / `I` | Select by pattern / Unselect by pattern / Invert selection |
| `Cmd/Ctrl+U` | Swap the panels |
| `Cmd/Ctrl+D` | Add the current folder to favorites |
| `Cmd/Ctrl+I` | File information |
| `Cmd/Ctrl+L` | Calculate folder sizes in both panels |
| `Alt+←` / `Alt+→` | Back / Forward |
| `Numpad +` / `Numpad -` / `Numpad *` | Select by pattern / Unselect by pattern / Invert selection |

Checksums can also be used from the File > 체크섬 생성… / 체크섬 확인… menu (Generate Checksums… / Verify Checksums…; CRC32, MD5, SHA-1, SHA-256, `.md5`, `.sha1`, `.sha256`, `.sfv`) and from the Command Palette.

Find Duplicate Files... in the Command Palette searches the active panel's folder (including subfolders) for files with identical content. It narrows candidates by size, then by the first 64 KB, then by a full SHA-256, so only likely duplicates are read completely. Empty files, files under 1 KB (adjustable), symlinks, hard links, other volumes, hidden files (optional) and cloud folders (CloudStorage, iCloud) are skipped. Marked files can only be moved to the Trash (never deleted permanently), and at least one file of every group always stays.

Compare File Contents in the Command Palette compares the contents of the cursor files in the two panels (or of two files picked in the active panel) side by side, line by line. It is read-only, ignores line ending differences (CRLF/LF), and collapses unchanged lines so that only three lines before and after each change remain. Files over 5 MB or binary files are only checked for equality with SHA-256, and the comparison is skipped when there are too many line-level differences.

Edit Attributes in the File Info dialog (or Edit File Attributes in the Command Palette) changes the modified time and the read-only flag of the selected item. It changes only the item itself and does not propagate into the folder, and changing a folder's modified time works only on macOS and Linux. Symbolic links cannot be changed.

The 명령 > 선택 도구 menu (Commands > Selection Tools) and the Command Palette let you save and restore a selection, save a selection to a file and load it, and copy the name, path, or details of the selected items to the clipboard.

PDF and PPTX previews show thumbnails on the left and the current page. Move with the arrow keys or PageUp/PageDown, and jump to the first or last page with Home/End. Charts, videos, and some images in PPTX appear as placeholders, and you can switch to the text view from the toolbar.

"배포용 압축" in the context menu (Create Distribution ZIP in the Command Palette) compresses without items the recipient does not need, leaving the originals untouched. Excluded names: `.git`, `.venv`, `node_modules`, `__pycache__`, `.ipynb_checkpoints`, `.DS_Store`, `Thumbs.db`, `._*`, `.env`, `.env.local`, `.env.development`, `.env.production`, `.env.test` and `.env.*.local`; `.env.example` is kept. Passwords or API keys written in other files are not filtered out. So that Windows can read them, names in a distribution ZIP are flagged as UTF-8 and decomposed (NFD) Hangul is composed; file contents and original names are unchanged.

In a ZIP preview, check files or folders and click "반대 패널에 풀기" (extract to the other panel). Only the checked entries are extracted, keeping their structure, into a new folder named after the archive (`name 2` if it exists). Existing files are never overwritten, nothing is extracted if the selection contains a symbolic link, and extracted files get the current modification time.

Folder sizes are marked by a symbol: no symbol (exact), `≥` (a lower bound that leaves out items that cannot be accessed), `+` (still being calculated, or some items failed to read), `~` (estimate), `-` (unknown). Calculating a folder size also stores the sizes of folders two levels below it. Sizes are apparent sizes in 1024-based units, so they can differ from the disk usage Finder shows, and other volumes and symlink targets are excluded from the total.

In folder synchronization, files with the same modified time but a different size are shown as `Different` and you have to choose the direction yourself. `All →` / `All ←` apply only to difference items whose direction is `skip`. When the same path is a file on one side and a folder on the other (`Type Mismatch`), the item is not synchronized.

If synchronization detects that the source or destination of an overwrite has changed since comparison, it skips that item and continues processing the others. Compare the folders again before synchronizing the skipped items.

Search supports regular expressions and conditions on hidden files, file type, extension, size, and modified date. You can also copy, move, and delete from the search results. Cancel stops a running search and keeps the results found so far.

Set the scope to File contents to search inside text files (code, Markdown, CSV, notebooks, and so on) line by line; each file shows its first matching line. In this scope `*` and `?` are matched literally, not as wildcards. Files over 5 MB, binaries, PDF/Office/HWPX documents, unreadable or protected files, cloud folders (CloudStorage, iCloud), and files not yet downloaded are not searched, and the number skipped is shown. Symbolic links are not followed. By default `node_modules` folders and `target` folders next to a `Cargo.toml` or `pom.xml` are skipped and counted; turn off "Skip node_modules and target folders" under Advanced to search them. The same option is off by default for name and path searches and can be turned on there too. Notebooks (`.ipynb`) show line numbers of the saved JSON.

Drag and drop works as follows.

- Dropping from the opposite panel or from outside the app copies to the target folder.
- Inside the same panel, files are copied, and when only folders are selected they are moved.
- When names collide, choose how to handle them in the confirmation dialog.

Short results are shown as toasts and long operations as a progress dialog. The Job Center shows the job history and failed jobs, and lets you retry them. After a file operation, both panels that show the same folder are refreshed together.

## Development commands

| Purpose | Command |
|---|---|
| App in development mode | `npm run tauri dev` |
| UI development server | `npm run dev` |
| Type check | `npm run typecheck` |
| Lint | `npm run lint` |
| Related frontend tests | `npm run test -- <test file or name>` |
| Full frontend checks | `npm run verify:frontend` |
| Full Rust checks | `npm run verify:rust` |
| Tauri command, permission, and frontend call name check | `npm run verify:tauri-commands` |
| All checks | `npm run verify` |
| Release checks and macOS app build | `npm run verify:release` |

The checks required for each kind of change and the actual behavior of the Git hooks are described in [AGENTS.md](AGENTS.md#검증).

## CI and the release cache

[CI](.github/workflows/ci.yml) and local `npm run verify` use the same frontend and tooling checks. `npm run verify:frontend-tests` runs type checking, lint, tests, and [coverage thresholds](vitest.config.ts). `npm run verify:tooling` checks Tauri registration and permissions, release tooling, and the [Linux dependency installer's](scripts/install-linux-tauri-deps.sh) retry behavior in offline fixtures on macOS and Linux. The installer fixtures can run in WSL on Windows.

[CI (Windows/macOS)](.github/workflows/ci-cross-platform.yml) runs Rust Clippy and tests on Windows and macOS for pushes to `main` and pull requests (lib tests only on Windows). [E2E](.github/workflows/e2e.yml) checks app launch, copy, and deletion of a test file after relevant pushes to `main`. Relevant pull requests and manual runs execute the full suite. Run it locally with `npm run test:e2e`. E2E runs independently of release publication.

[Prepare Release Cache](.github/workflows/release-cache.yml) only prepares a cache by precompiling the release dependencies of the three operating systems when Rust code, dependencies, or build settings land on main (it does not run for documentation-only changes and can be started manually from Actions). Releases reuse this cache through the shared [Rust setup](.github/actions/setup-release-rust/action.yml), and because GitHub limits cache sharing between tags, push the release tag after the corresponding run on main has succeeded when dependencies have changed.

## Build and release

Build the local app package with `npm run tauri build`. The result is created under `src-tauri/target/release/bundle/`.

A release keeps feature change commits separate from version change commits, and commits, tags, and pushes stay within the scope the user approved.

1. Verify and commit the feature changes.
2. Raise the version with `npm version <patch|minor|major> --no-git-tag-version`.
3. Run `npm run verify:release` to confirm the version match, all checks, and the app build. This command currently uses `--bundles app`, so run it on macOS.
4. Review `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `index.html`, and include them in the version commit. If running Cargo changed the app version in `src-tauri/Cargo.lock`, include that as well.
5. Create the annotated tag `v<version>` on the version commit. Existing release tags are neither reused nor moved.
6. Check the target branch and tag, then run `npm run release:push` (requires a `gh` login). It pushes `main` and pushes the tag only after the Windows check of that commit succeeds. If the check fails or does not finish within 60 minutes, the tag is not pushed; fix the cause and run it again.

`version-sync.cjs` writes the npm version into the Tauri configuration and window title, the Cargo manifest, and the HTML title. The npm `version` script stages the Tauri configuration, the Cargo manifest, and `index.html` automatically, so check `git diff --cached` after a version update as well.

A GitHub release starts on a `v*` tag push or a manual run on `main` or the matching tag. Draft creation and builds require an existing remote version tag at the run's commit and a successful Windows check from that commit's push to `main`. The workflow verifies the tag and assets before publication. [Release workflow](.github/workflows/release.yml) · [Release asset verification](scripts/verify-release-assets.sh)

## Troubleshooting

- **Port 1420 in use:** check with `lsof -ti tcp:1420` and stop only the processes confirmed to be the app development server.
- **Tauri command permission error:** run `npm run verify:tauri-commands` to check the registration, permission, and capability wiring.
- **macOS trash permission error:** in System Settings → Privacy & Security, check MyCommander's access under Files and Folders and its Finder permission under Automation. The permissions of the files themselves have to be checked as well.
- **Screen freeze after macOS sleep:** automatic recovery code handles it. If it happens repeatedly, see [useRendererRecovery.ts](src/hooks/useRendererRecovery.ts).
- **Git status missing on Windows:** check whether Git is on the PATH. Without Git the app runs without the status display.
- **Rust artifacts growing:** run `cargo clean --manifest-path src-tauri/Cargo.toml` only when you actually need to clean up. Everything has to be compiled again afterwards.

## Documentation

| Document | Contents |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Implementation structure and design policies to keep |
| [src/CLAUDE.md](src/CLAUDE.md) · [src-tauri/CLAUDE.md](src-tauri/CLAUDE.md) | How the frontend and backend code is connected |
| [AGENTS.md](AGENTS.md) | Rules for work, questions, verification, and commits |
| `TASKS.md` (local only, not committed to the repository) | Progress, recent check results, what to do next |
