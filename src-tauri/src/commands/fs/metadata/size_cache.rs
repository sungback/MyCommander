// 폴더 크기 캐시를 앱 데이터 폴더의 JSON 파일(size-cache-v1.json)로 읽고 쓴다.
// 상태·만료(TTL) 규칙의 기준은 이 파일이다.
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const CACHE_VERSION: u8 = 1;
const CACHE_FILE_NAME: &str = "size-cache-v1.json";
const DEFAULT_MAX_ENTRIES: usize = 10_000;
// exact·limited는 오래 유지하고, 추정값(estimated·partial)은 더 빨리 만료시켜 다시 계산하게 한다.
const EXACT_TTL_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const ESTIMATE_TTL_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySizeCacheEntry {
    pub size: u64,
    // exact | limited | estimated | partial. 계산 중 같은 일시 상태는 저장하지 않는다.
    pub status: String,
    // 크기를 계산한 시각(ms). 만료(stale) 판정에 쓴다.
    pub scanned_at: u64,
    // 사용자가 마지막으로 쓴 시각(ms). 항목이 너무 많을 때 오래된 것부터 지우는 기준이다.
    pub last_used_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySizeCacheSnapshot {
    pub version: u8,
    pub entries: HashMap<String, DirectorySizeCacheEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySizeCacheLoadedEntry {
    pub path: String,
    pub size: u64,
    pub status: String,
    pub scanned_at: u64,
    pub last_used_at: u64,
    // TTL이 지났다는 뜻이다. 값은 그대로 두고 호출자가 estimated/stale로 복원해 다시 검증한다.
    pub is_stale: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySizeCacheLoadResult {
    pub version: u8,
    pub entries: Vec<DirectorySizeCacheLoadedEntry>,
    pub loaded_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySizeCacheEntryUpdate {
    pub path: String,
    pub size: u64,
    pub status: String,
    pub scanned_at: Option<u64>,
    /// 사용자가 이 경로를 쓴 시각. 없으면 기존 값을 유지하고, 새 항목이면 0으로 둬 가장 먼저 정리되게 한다
    /// (상위 폴더를 계산하며 함께 저장한 하위 폴더가 실제로 쓰던 항목을 밀어내지 않게 한다).
    pub last_used_at: Option<u64>,
}

/// 캐시를 읽어 만료 여부를 계산해 돌려준다. 사라진 경로의 항목은 이때 파일에서도 지운다.
pub async fn load_dir_size_cache(app: AppHandle) -> Result<DirectorySizeCacheLoadResult, String> {
    tokio::task::spawn_blocking(move || {
        let file_path = cache_file_path(&app)?;
        let now_ms = now_ms();
        let mut snapshot = read_snapshot_from_path(&file_path)?;
        // 삭제되었거나 이동한 폴더의 오래된 크기가 다시 나타나지 않도록 로드할 때 정리한다.
        if remove_missing_entries(&mut snapshot) > 0 {
            write_snapshot_to_path(&file_path, &snapshot)?;
        }
        Ok(build_load_result(snapshot, now_ms, DEFAULT_MAX_ENTRIES))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 항목을 병합 저장하고 최대 개수를 넘으면 오래 쓰지 않은 항목부터 정리한다.
pub async fn upsert_dir_size_cache_entries(
    app: AppHandle,
    entries: Vec<DirectorySizeCacheEntryUpdate>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        if entries.is_empty() {
            return Ok(());
        }

        let file_path = cache_file_path(&app)?;
        let mut snapshot = read_snapshot_from_path(&file_path)?;
        apply_entry_updates(&mut snapshot, entries, now_ms());
        prune_snapshot(&mut snapshot, DEFAULT_MAX_ENTRIES);
        write_snapshot_to_path(&file_path, &snapshot)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub async fn delete_dir_size_cache_entries(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        if paths.is_empty() {
            return Ok(());
        }

        let file_path = cache_file_path(&app)?;
        let mut snapshot = read_snapshot_from_path(&file_path)?;
        let mut changed = false;

        for path in paths {
            if snapshot.entries.remove(path.trim()).is_some() {
                changed = true;
            }
        }

        if changed {
            write_snapshot_to_path(&file_path, &snapshot)?;
        }

        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn cache_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve app data dir: {error}"))?;
    Ok(app_dir.join(CACHE_FILE_NAME))
}

fn read_snapshot_from_path(file_path: &Path) -> Result<DirectorySizeCacheSnapshot, String> {
    if !file_path.exists() {
        return Ok(empty_snapshot());
    }

    let content = fs::read_to_string(file_path)
        .map_err(|error| format!("Failed to read directory size cache: {error}"))?;
    // 파일이 깨졌거나 형식이 달라도 캐시일 뿐이므로 빈 상태로 시작한다(읽기 자체의 실패는 오류로 올린다).
    Ok(parse_snapshot(&content).unwrap_or_else(|_| empty_snapshot()))
}

fn parse_snapshot(content: &str) -> Result<DirectorySizeCacheSnapshot, serde_json::Error> {
    let mut snapshot: DirectorySizeCacheSnapshot = serde_json::from_str(content)?;
    sanitize_snapshot(&mut snapshot);
    Ok(snapshot)
}

// 빈 경로와 알 수 없는 상태(계산 중 등)의 항목은 버린다.
fn sanitize_snapshot(snapshot: &mut DirectorySizeCacheSnapshot) {
    snapshot.version = CACHE_VERSION;
    snapshot
        .entries
        .retain(|path, entry| !path.trim().is_empty() && is_stable_status(&entry.status));
}

fn empty_snapshot() -> DirectorySizeCacheSnapshot {
    DirectorySizeCacheSnapshot {
        version: CACHE_VERSION,
        entries: HashMap::new(),
    }
}

fn build_load_result(
    mut snapshot: DirectorySizeCacheSnapshot,
    now_ms: u64,
    max_entries: usize,
) -> DirectorySizeCacheLoadResult {
    prune_snapshot(&mut snapshot, max_entries);

    let mut entries = snapshot
        .entries
        .into_iter()
        .map(|(path, entry)| DirectorySizeCacheLoadedEntry {
            is_stale: is_entry_stale(&entry, now_ms),
            path,
            size: entry.size,
            status: entry.status,
            scanned_at: entry.scanned_at,
            last_used_at: entry.last_used_at,
        })
        .collect::<Vec<_>>();

    entries.sort_by(|a, b| a.path.cmp(&b.path));

    DirectorySizeCacheLoadResult {
        version: CACHE_VERSION,
        entries,
        loaded_at: now_ms,
    }
}

fn prune_snapshot(snapshot: &mut DirectorySizeCacheSnapshot, max_entries: usize) {
    sanitize_snapshot(snapshot);

    if max_entries == 0 {
        snapshot.entries.clear();
        return;
    }

    if snapshot.entries.len() <= max_entries {
        return;
    }

    let mut entries_by_age = snapshot
        .entries
        .iter()
        .map(|(path, entry)| (path.clone(), entry.last_used_at))
        .collect::<Vec<_>>();
    entries_by_age.sort_by_key(|(_, last_used_at)| *last_used_at);

    let remove_count = snapshot.entries.len().saturating_sub(max_entries);
    for (path, _) in entries_by_age.into_iter().take(remove_count) {
        snapshot.entries.remove(&path);
    }
}

// 이 문자열이 경로에 있으면 클라우드 동기화 폴더로 보고, 오프라인·미마운트일 때 '없음'으로 오판해 지우지 않는다.
const CLOUD_PATH_MARKERS: [&str; 10] = [
    "cloudstorage",
    "mobile documents",
    "icloud",
    "onedrive",
    "dropbox",
    "drivefs",
    "google drive",
    "my drive",
    "shared drives",
    "드라이브",
];

/// 스냅샷에서 실제로 사라진 경로의 항목을 제거하고 제거한 개수를 반환한다.
fn remove_missing_entries(snapshot: &mut DirectorySizeCacheSnapshot) -> usize {
    let before = snapshot.entries.len();
    snapshot
        .entries
        .retain(|path, _| !is_confirmed_missing_path(Path::new(path)));
    before - snapshot.entries.len()
}

/// 경로가 사라졌다고 확신할 수 있을 때만 true.
/// 분리된 외장 볼륨, 클라우드 경로, 권한 오류처럼 판단할 수 없는 경우에는 항목을 유지한다.
fn is_confirmed_missing_path(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }

    let lowered = path.to_string_lossy().to_lowercase();
    if CLOUD_PATH_MARKERS
        .iter()
        .any(|marker| lowered.contains(marker))
    {
        return false;
    }

    if let Some(volume_root) = volume_root_of(path) {
        if !volume_root.exists() {
            return false;
        }
    }

    matches!(
        fs::symlink_metadata(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound
    )
}

/// 외장 볼륨/드라이브 루트(`/Volumes/<name>`, `D:\`)를 반환한다. 해당하지 않으면 None.
fn volume_root_of(path: &Path) -> Option<PathBuf> {
    use std::path::Component;

    let mut components = path.components();
    let first = components.next()?;

    if let Component::Prefix(prefix) = first {
        let mut root = PathBuf::from(prefix.as_os_str());
        root.push(std::path::MAIN_SEPARATOR_STR);
        return Some(root);
    }

    if !matches!(first, Component::RootDir) {
        return None;
    }

    match (components.next(), components.next()) {
        (Some(Component::Normal(top)), Some(Component::Normal(name))) if top == "Volumes" => {
            Some(PathBuf::from("/Volumes").join(name))
        }
        _ => None,
    }
}

fn is_entry_stale(entry: &DirectorySizeCacheEntry, now_ms: u64) -> bool {
    let ttl = match entry.status.as_str() {
        // limited: 끝까지 계산했지만 권한이 없는 항목을 뺀 하한값. 다시 계산해도 같으므로 exact와 같은 TTL을 쓴다.
        "exact" | "limited" => EXACT_TTL_MS,
        "estimated" | "partial" => ESTIMATE_TTL_MS,
        _ => return true,
    };

    match entry.scanned_at.checked_add(ttl) {
        Some(expires_at) => expires_at <= now_ms,
        None => true,
    }
}

fn is_stable_status(status: &str) -> bool {
    matches!(status, "exact" | "limited" | "estimated" | "partial")
}

// 임시 파일에 먼저 쓴 뒤 교체한다. 쓰기 중 실패해도 기존 캐시 파일은 건드리지 않는다.
fn write_snapshot_to_path(
    file_path: &Path,
    snapshot: &DirectorySizeCacheSnapshot,
) -> Result<(), String> {
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Failed to create directory size cache dir: {error}"))?;
    }

    let content = serde_json::to_string_pretty(snapshot)
        .map_err(|error| format!("Failed to encode directory size cache: {error}"))?;
    let temp_path = file_path.with_extension("json.tmp");
    fs::write(&temp_path, content)
        .map_err(|error| format!("Failed to write directory size cache temp file: {error}"))?;

    if file_path.exists() {
        fs::remove_file(file_path)
            .map_err(|error| format!("Failed to replace directory size cache: {error}"))?;
    }

    fs::rename(&temp_path, file_path)
        .map_err(|error| format!("Failed to finalize directory size cache: {error}"))
}

fn apply_entry_updates(
    snapshot: &mut DirectorySizeCacheSnapshot,
    entries: Vec<DirectorySizeCacheEntryUpdate>,
    now_ms: u64,
) {
    for entry in entries {
        let path = entry.path.trim();
        if path.is_empty() || !is_stable_status(&entry.status) {
            continue;
        }

        let scanned_at = entry.scanned_at.unwrap_or(now_ms);
        // 갱신에 last_used_at이 없으면 기존 값을 유지하고, 새 항목이면 0이다(DirectorySizeCacheEntryUpdate 참고).
        let last_used_at = entry.last_used_at.unwrap_or_else(|| {
            snapshot
                .entries
                .get(path)
                .map_or(0, |existing| existing.last_used_at)
        });
        snapshot.entries.insert(
            path.to_string(),
            DirectorySizeCacheEntry {
                size: entry.size,
                status: entry.status,
                scanned_at,
                last_used_at,
            },
        );
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::{
        apply_entry_updates, build_load_result, empty_snapshot, parse_snapshot, prune_snapshot,
        remove_missing_entries, write_snapshot_to_path, DirectorySizeCacheEntry,
        DirectorySizeCacheEntryUpdate, DirectorySizeCacheSnapshot,
    };
    use std::collections::HashMap;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parse_snapshot_drops_unstable_or_empty_entries() {
        let snapshot = parse_snapshot(
            r#"{
              "version": 1,
              "entries": {
                "/exact": {
                  "size": 10,
                  "status": "exact",
                  "scannedAt": 100,
                  "lastUsedAt": 100
                },
                "/calculating": {
                  "size": 20,
                  "status": "calculating",
                  "scannedAt": 100,
                  "lastUsedAt": 100
                },
                "": {
                  "size": 30,
                  "status": "exact",
                  "scannedAt": 100,
                  "lastUsedAt": 100
                }
              }
            }"#,
        )
        .unwrap();

        assert_eq!(snapshot.version, 1);
        assert_eq!(snapshot.entries.len(), 1);
        assert!(snapshot.entries.contains_key("/exact"));
    }

    #[test]
    fn load_result_marks_exact_and_estimates_stale_by_ttl() {
        let now_ms = 1_000_000_000;
        let mut snapshot = empty_snapshot();
        snapshot.entries.insert(
            "/fresh-exact".to_string(),
            entry(1, "exact", now_ms - 1_000),
        );
        snapshot.entries.insert(
            "/stale-exact".to_string(),
            entry(1, "exact", now_ms - 8 * 24 * 60 * 60 * 1000),
        );
        snapshot.entries.insert(
            "/stale-estimate".to_string(),
            entry(1, "estimated", now_ms - 2 * 24 * 60 * 60 * 1000),
        );
        snapshot.entries.insert(
            "/fresh-limited".to_string(),
            entry(1, "limited", now_ms - 2 * 24 * 60 * 60 * 1000),
        );

        let result = build_load_result(snapshot, now_ms, 10);

        let fresh = result
            .entries
            .iter()
            .find(|entry| entry.path == "/fresh-exact")
            .unwrap();
        let stale_exact = result
            .entries
            .iter()
            .find(|entry| entry.path == "/stale-exact")
            .unwrap();
        let stale_estimate = result
            .entries
            .iter()
            .find(|entry| entry.path == "/stale-estimate")
            .unwrap();
        let fresh_limited = result
            .entries
            .iter()
            .find(|entry| entry.path == "/fresh-limited")
            .unwrap();

        assert!(!fresh.is_stale);
        assert!(stale_exact.is_stale);
        assert!(stale_estimate.is_stale);
        assert!(!fresh_limited.is_stale);
    }

    #[test]
    fn apply_entry_updates_keeps_last_used_when_update_omits_it() {
        let mut snapshot = empty_snapshot();
        snapshot
            .entries
            .insert("/visited".to_string(), entry(1, "exact", 500));
        let update = |path: &str, last_used_at: Option<u64>| DirectorySizeCacheEntryUpdate {
            path: path.to_string(),
            size: 9,
            status: "exact".to_string(),
            scanned_at: Some(900),
            last_used_at,
        };

        apply_entry_updates(
            &mut snapshot,
            vec![
                update("/visited", None),
                update("/new-child", None),
                update("/touched", Some(950)),
            ],
            1_000,
        );

        let visited = &snapshot.entries["/visited"];
        assert_eq!(
            (visited.size, visited.scanned_at, visited.last_used_at),
            (9, 900, 500)
        );
        // 사용자가 쓴 적 없는 새 항목은 가장 먼저 정리된다.
        assert_eq!(snapshot.entries["/new-child"].last_used_at, 0);
        assert_eq!(snapshot.entries["/touched"].last_used_at, 950);
    }

    #[test]
    fn prune_snapshot_keeps_most_recently_used_entries() {
        let mut snapshot = DirectorySizeCacheSnapshot {
            version: 1,
            entries: HashMap::from([
                ("/old".to_string(), entry(1, "exact", 100)),
                ("/middle".to_string(), entry(2, "exact", 200)),
                ("/new".to_string(), entry(3, "exact", 300)),
            ]),
        };

        prune_snapshot(&mut snapshot, 2);

        assert!(!snapshot.entries.contains_key("/old"));
        assert!(snapshot.entries.contains_key("/middle"));
        assert!(snapshot.entries.contains_key("/new"));
    }

    #[test]
    fn write_snapshot_to_path_creates_parent_and_roundtrips_json() {
        let root = make_temp_dir("size-cache-write");
        let file_path = root.join("nested").join("size-cache-v1.json");
        let mut snapshot = empty_snapshot();
        snapshot
            .entries
            .insert("/dir".to_string(), entry(123, "partial", 456));

        write_snapshot_to_path(&file_path, &snapshot).unwrap();
        let content = fs::read_to_string(&file_path).unwrap();
        let parsed = parse_snapshot(&content).unwrap();

        assert_eq!(parsed.entries.get("/dir").unwrap().size, 123);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn remove_missing_entries_drops_only_confirmed_missing_paths() {
        let root = make_temp_dir("size-cache-missing");
        let existing = root.join("existing");
        fs::create_dir_all(&existing).unwrap();
        let missing = root.join("missing");
        let cloud_missing = root.join("CloudStorage").join("missing");
        let mut snapshot = empty_snapshot();
        for path in [
            existing.to_str().unwrap(),
            missing.to_str().unwrap(),
            cloud_missing.to_str().unwrap(),
            "/Volumes/__mycommander_unplugged_volume__/project",
            "relative/path",
        ] {
            snapshot
                .entries
                .insert(path.to_string(), entry(1, "exact", 100));
        }

        let removed = remove_missing_entries(&mut snapshot);

        assert_eq!(removed, 1);
        assert!(snapshot.entries.contains_key(existing.to_str().unwrap()));
        assert!(!snapshot.entries.contains_key(missing.to_str().unwrap()));
        assert!(snapshot
            .entries
            .contains_key(cloud_missing.to_str().unwrap()));
        assert!(snapshot
            .entries
            .contains_key("/Volumes/__mycommander_unplugged_volume__/project"));
        assert!(snapshot.entries.contains_key("relative/path"));

        fs::remove_dir_all(root).unwrap();
    }

    fn entry(size: u64, status: &str, timestamp: u64) -> DirectorySizeCacheEntry {
        DirectorySizeCacheEntry {
            size,
            status: status.to_string(),
            scanned_at: timestamp,
            last_used_at: timestamp,
        }
    }

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let id = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("mycommander-{label}-{id}"));
        fs::create_dir_all(&path).unwrap();
        path
    }
}
