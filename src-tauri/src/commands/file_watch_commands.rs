// 파일 시스템 감시: notify 이벤트를 모아 디바운스한 뒤 "filesystem-changed" 이벤트로 프런트엔드에 알린다.
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::mpsc;
use tokio::time::Duration;

// 이벤트가 이 시간 동안 더 오지 않으면 한 번에 묶어 보낸다(연속 변경 시 갱신 폭주 방지).
const DEBOUNCE_DURATION: Duration = Duration::from_millis(200);

/// Tauri 상태로 관리되는 감시자 보관소. 감시자는 첫 동기화 때 늦게 만든다.
#[derive(Default)]
pub struct FileWatcherState {
    inner: Mutex<FileWatcherManager>,
}

#[derive(Default)]
struct FileWatcherManager {
    watcher: Option<RecommendedWatcher>,
    // 현재 실제로 감시 중인 경로(정규화된 절대 경로). 다음 동기화 때 차이 계산에 쓴다.
    watched_paths: HashSet<PathBuf>,
    _event_tx: Option<mpsc::UnboundedSender<Event>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileSystemChangedPayload {
    // 갱신할 디렉터리: 변경된 경로 자신과 그 부모를 모두 포함한다.
    directories: Vec<String>,
    // 실제로 변경된 경로만 담는다.
    paths: Vec<String>,
}

/// 감시 대상을 `paths`와 같게 맞춘다. 이미 감시 중인 경로는 건드리지 않고 추가·제거분만 반영한다.
#[tauri::command(rename_all = "snake_case")]
pub fn sync_watched_directories(
    app: AppHandle,
    state: State<'_, FileWatcherState>,
    paths: Vec<String>,
) -> Result<(), String> {
    let desired_paths = collect_watchable_paths(paths);
    let mut manager = state
        .inner
        .lock()
        .map_err(|_| "Failed to lock file watcher state".to_string())?;

    if manager.watcher.is_none() {
        let (watcher, tx) = build_watcher(app)?;
        manager.watcher = Some(watcher);
        manager._event_tx = Some(tx);
    }

    // MutexGuard를 통해서는 필드를 나눠 빌릴 수 없어 먼저 &mut로 푼다.
    let manager = &mut *manager;
    let watcher = manager
        .watcher
        .as_mut()
        .ok_or_else(|| "File watcher is not initialized".to_string())?;

    apply_watch_changes(
        watcher,
        &mut manager.watched_paths,
        desired_paths,
        |watcher, path| watcher.watch(path, RecursiveMode::Recursive),
        |watcher, path| watcher.unwatch(path),
    )
}

// 감시 중인 경로(`watched`)와 원하는 경로의 차이만 반영한다.
fn apply_watch_changes<W>(
    watcher: &mut W,
    watched: &mut HashSet<PathBuf>,
    desired: HashSet<PathBuf>,
    watch: impl Fn(&mut W, &Path) -> notify::Result<()>,
    unwatch: impl Fn(&mut W, &Path) -> notify::Result<()>,
) -> Result<(), String> {
    let paths_to_remove: Vec<PathBuf> = watched.difference(&desired).cloned().collect();
    let paths_to_add: Vec<PathBuf> = desired.difference(watched).cloned().collect();

    // 삭제된 폴더(Linux 등)는 감시 해제가 실패한다. 여기서 중단하면 이후 동기화가 모두 막히므로 기록하고 넘어간다.
    for path in &paths_to_remove {
        if let Err(error) = unwatch(watcher, path) {
            eprintln!("failed to stop watching {}: {error}", path.display());
        }
        watched.remove(path);
    }

    // 감시에 성공한 경로만 기록해, 중간에 실패해도 목록이 실제 상태와 어긋나지 않게 한다.
    for path in paths_to_add {
        watch(watcher, &path)
            .map_err(|error| format!("Failed to watch {}: {error}", path.display()))?;
        watched.insert(path);
    }

    Ok(())
}

fn build_watcher(
    app: AppHandle,
) -> Result<(RecommendedWatcher, mpsc::UnboundedSender<Event>), String> {
    let (tx, rx) = mpsc::unbounded_channel::<Event>();

    tauri::async_runtime::spawn(run_debounce_task(app, rx));

    let tx_clone = tx.clone();
    let watcher = notify::recommended_watcher(move |event: notify::Result<Event>| match event {
        // 읽기·열기 같은 Access 이벤트는 목록 갱신 사유가 아니므로 버린다.
        Ok(event) if !matches!(event.kind, EventKind::Access(_)) => {
            let _ = tx_clone.send(event);
        }
        Err(error) => eprintln!("file watcher error: {error}"),
        _ => {}
    })
    .map_err(|error| error.to_string())?;

    Ok((watcher, tx))
}

// 첫 이벤트를 받으면 DEBOUNCE_DURATION 동안 조용해질 때까지 모은 뒤 한 번에 내보낸다.
// 채널이 닫히면(None) 남은 이벤트를 내보내고 종료한다.
async fn run_debounce_task(app: AppHandle, mut rx: mpsc::UnboundedReceiver<Event>) {
    let mut pending: Vec<Event> = Vec::new();

    loop {
        match rx.recv().await {
            None => break,
            Some(event) => pending.push(event),
        }

        loop {
            match tokio::time::timeout(DEBOUNCE_DURATION, rx.recv()).await {
                Ok(Some(event)) => pending.push(event),
                Ok(None) => {
                    emit_batched_events(&app, std::mem::take(&mut pending));
                    return;
                }
                Err(_) => break,
            }
        }

        emit_batched_events(&app, std::mem::take(&mut pending));
    }
}

fn emit_batched_events(app: &AppHandle, events: Vec<Event>) {
    let filtered_paths: Vec<PathBuf> = events
        .into_iter()
        .flat_map(|e| {
            let kind = e.kind;
            e.paths.into_iter().map(move |p| (p, kind))
        })
        .filter(|(path, kind)| !should_ignore_noisy_metadata_event_path(path, kind))
        .map(|(path, _)| path)
        .collect();

    let (directories, paths) = collect_changed_directories_and_paths(&filtered_paths);
    if directories.is_empty() && paths.is_empty() {
        return;
    }

    let payload = FileSystemChangedPayload { directories, paths };
    let _ = app.emit("filesystem-changed", payload);
}

// .git 내부와 Windows AppData 하위는 변경이 잦아 갱신 노이즈가 되므로 제외한다.
// .git 폴더 자체는 생성·삭제만 통과시켜, 저장소가 생기고 사라지는 것은 반영한다.
fn should_ignore_noisy_metadata_event_path(path: &Path, event_kind: &EventKind) -> bool {
    if is_windows_app_data_descendant(path) {
        return true;
    }

    if is_vcs_metadata_descendant(path) {
        return true;
    }

    is_vcs_metadata_directory(path)
        && !matches!(event_kind, EventKind::Create(_) | EventKind::Remove(_))
}

fn is_vcs_metadata_descendant(path: &Path) -> bool {
    let mut inside_vcs_metadata = false;

    for component in path.components() {
        if inside_vcs_metadata {
            return true;
        }

        inside_vcs_metadata = is_vcs_metadata_name(component.as_os_str());
    }

    false
}

fn is_vcs_metadata_directory(path: &Path) -> bool {
    path.file_name().map(is_vcs_metadata_name).unwrap_or(false)
}

fn is_vcs_metadata_name(name: &std::ffi::OsStr) -> bool {
    name.to_string_lossy().eq_ignore_ascii_case(".git")
}

// Windows 형태의 경로(백슬래시 또는 드라이브 문자)일 때만 판단한다.
// 그래서 유닉스 경로에 AppData 폴더가 있어도 제외되지 않는다.
fn is_windows_app_data_descendant(path: &Path) -> bool {
    let raw_path = path.to_string_lossy();
    let is_windows_like_path =
        raw_path.contains('\\') || raw_path.as_bytes().get(1).is_some_and(|byte| *byte == b':');

    if !is_windows_like_path {
        return false;
    }

    let normalized = raw_path.replace('\\', "/");
    let components: Vec<&str> = normalized
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();

    components
        .iter()
        .position(|component| component.eq_ignore_ascii_case("AppData"))
        .is_some_and(|index| index + 1 < components.len())
}

// 빈 문자열, 상대 경로, 디렉터리가 아닌 경로는 감시 대상에서 뺀다.
// 비교가 일관되도록 정규화하고, 실패하면 원래 경로를 쓴다.
fn collect_watchable_paths(paths: Vec<String>) -> HashSet<PathBuf> {
    paths
        .into_iter()
        .filter_map(|raw_path| {
            let trimmed = raw_path.trim();
            if trimmed.is_empty() {
                return None;
            }

            let candidate = PathBuf::from(trimmed);
            if !candidate.is_absolute() || !candidate.is_dir() {
                return None;
            }

            Some(std::fs::canonicalize(&candidate).unwrap_or(candidate))
        })
        .collect()
}

// 변경 경로가 폴더일 수도 있어 경로 자신과 부모를 모두 갱신 대상 디렉터리로 넣는다.
fn collect_changed_directories_and_paths(event_paths: &[PathBuf]) -> (Vec<String>, Vec<String>) {
    let mut directory_set = HashSet::new();
    let mut path_set = HashSet::new();

    for path in event_paths {
        if let Some(path_text) = path_to_string(path) {
            path_set.insert(path_text.clone());
            directory_set.insert(path_text);
        }

        if let Some(parent) = path.parent().and_then(path_to_string) {
            directory_set.insert(parent);
        }
    }

    let mut directories: Vec<String> = directory_set.into_iter().collect();
    let mut paths: Vec<String> = path_set.into_iter().collect();
    directories.sort_unstable();
    paths.sort_unstable();

    (directories, paths)
}

fn path_to_string(path: &Path) -> Option<String> {
    if path.as_os_str().is_empty() {
        return None;
    }

    Some(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::{
        apply_watch_changes, collect_changed_directories_and_paths, collect_watchable_paths,
        should_ignore_noisy_metadata_event_path,
    };
    use notify::event::{CreateKind, DataChange, ModifyKind, RemoveKind};
    use notify::EventKind;
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn collect_watchable_paths_keeps_absolute_directories_only() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("valid time")
            .as_nanos();
        let temp_root = std::env::temp_dir().join(format!("mycommander-watch-{unique}"));
        let nested_dir = temp_root.join("nested");
        let file_path = temp_root.join("file.txt");

        std::fs::create_dir_all(&nested_dir).expect("create nested dir");
        std::fs::write(&file_path, "content").expect("create file");

        let watch_paths = collect_watchable_paths(vec![
            nested_dir.to_string_lossy().to_string(),
            file_path.to_string_lossy().to_string(),
            "relative/path".to_string(),
        ]);

        assert_eq!(watch_paths.len(), 1);
        assert!(watch_paths.iter().any(|path| path.ends_with("nested")));

        let _ = std::fs::remove_file(file_path);
        let _ = std::fs::remove_dir_all(temp_root);
    }

    #[test]
    fn collect_changed_directories_and_paths_includes_parent_directories() {
        let base = PathBuf::from("/tmp/mycommander");
        let changed_file = base.join("file.txt");

        let (directories, paths) =
            collect_changed_directories_and_paths(std::slice::from_ref(&changed_file));

        assert!(paths.contains(&changed_file.to_string_lossy().to_string()));
        assert!(directories.contains(&changed_file.to_string_lossy().to_string()));
        assert!(directories.contains(&base.to_string_lossy().to_string()));
    }

    #[test]
    fn noisy_metadata_filter_ignores_git_internal_changes() {
        let internal_file = PathBuf::from("/tmp/mycommander/.git/index.lock");
        let internal_dir = PathBuf::from("/tmp/mycommander/.git/objects");
        let git_dir = PathBuf::from("/tmp/mycommander/.git");
        let gitignore = PathBuf::from("/tmp/mycommander/.gitignore");
        let modify = EventKind::Modify(ModifyKind::Data(DataChange::Any));

        assert!(should_ignore_noisy_metadata_event_path(
            &internal_file,
            &modify
        ));
        assert!(should_ignore_noisy_metadata_event_path(
            &internal_dir,
            &modify
        ));
        assert!(should_ignore_noisy_metadata_event_path(&git_dir, &modify));
        assert!(!should_ignore_noisy_metadata_event_path(
            &gitignore, &modify
        ));
    }

    #[test]
    fn noisy_metadata_filter_keeps_git_directory_lifecycle_changes() {
        let git_dir = PathBuf::from("/tmp/mycommander/.git");

        assert!(!should_ignore_noisy_metadata_event_path(
            &git_dir,
            &EventKind::Create(CreateKind::Folder)
        ));
        assert!(!should_ignore_noisy_metadata_event_path(
            &git_dir,
            &EventKind::Remove(RemoveKind::Folder)
        ));
    }

    #[test]
    fn noisy_metadata_filter_ignores_windows_app_data_descendants() {
        let app_data = PathBuf::from(r"C:\Users\sam\AppData");
        let app_data_child = PathBuf::from(r"C:\Users\sam\AppData\Local\Temp\cache.bin");
        let app_data_child_with_slashes = PathBuf::from(r"C:/Users/sam/AppData/Local/cache.bin");
        let unix_app_data_child = PathBuf::from("/Users/sam/AppData/Local/cache.bin");
        let similarly_named_dir = PathBuf::from(r"C:\Users\sam\AppDataBackup\cache.bin");
        let modify = EventKind::Modify(ModifyKind::Data(DataChange::Any));

        assert!(!should_ignore_noisy_metadata_event_path(&app_data, &modify));
        assert!(should_ignore_noisy_metadata_event_path(
            &app_data_child,
            &modify
        ));
        assert!(should_ignore_noisy_metadata_event_path(
            &app_data_child_with_slashes,
            &modify
        ));
        assert!(!should_ignore_noisy_metadata_event_path(
            &unix_app_data_child,
            &modify
        ));
        assert!(!should_ignore_noisy_metadata_event_path(
            &similarly_named_dir,
            &modify
        ));
    }

    #[test]
    fn apply_watch_changes_continues_when_unwatch_fails() {
        let mut watched = HashSet::from([PathBuf::from("/deleted")]);
        let desired = HashSet::from([PathBuf::from("/kept")]);
        let mut added: Vec<PathBuf> = Vec::new();

        let result = apply_watch_changes(
            &mut added,
            &mut watched,
            desired.clone(),
            |added, path| {
                added.push(path.to_path_buf());
                Ok(())
            },
            |_, _| Err(notify::Error::watch_not_found()),
        );

        assert!(result.is_ok());
        assert_eq!(added, vec![PathBuf::from("/kept")]);
        assert_eq!(watched, desired);
    }
}
