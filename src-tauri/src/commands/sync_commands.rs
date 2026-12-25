use super::fs::metadata::is_hidden_entry;
use super::fs::operations::copy::replace_file_after_check;
use super::fs::shared::{entry_identity, validate_fs_path, EntryId};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

#[derive(Serialize, Clone, PartialEq, Debug)]
pub enum SyncStatus {
    LeftOnly,
    RightOnly,
    LeftNewer,
    RightNewer,
    Different,
    Same,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncEntryKind {
    File,
    Directory,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum SyncSide {
    Left,
    Right,
}

/// 읽지 못해 비교에서 뺀 항목
#[derive(Serialize)]
pub struct SkippedEntry {
    side: SyncSide,
    rel_path: String,
}

#[derive(Serialize)]
pub struct CompareResult {
    items: Vec<SyncItem>,
    skipped: Vec<SkippedEntry>,
}

#[derive(Serialize)]
pub struct SyncItem {
    rel_path: String,
    left_path: Option<String>,
    right_path: Option<String>,
    left_kind: Option<SyncEntryKind>,
    right_kind: Option<SyncEntryKind>,
    left_revision: Option<String>,
    right_revision: Option<String>,
    status: SyncStatus,
}

struct FileInfo {
    path: String,
    last_modified: Option<u64>,
    size: u64,
    kind: SyncEntryKind,
    revision: Option<String>,
}

fn normalize_relative_path(path: &str) -> String {
    path.replace('\\', "/").trim_matches('/').to_string()
}

fn is_descendant_relative_path(ancestor: &str, candidate: &str) -> bool {
    let normalized_ancestor = normalize_relative_path(ancestor);
    let normalized_candidate = normalize_relative_path(candidate);

    if normalized_ancestor.is_empty() || normalized_ancestor == normalized_candidate {
        return false;
    }

    normalized_candidate.starts_with(&format!("{normalized_ancestor}/"))
}

fn is_one_sided_directory(item: &SyncItem) -> bool {
    matches!(
        (&item.status, item.left_kind, item.right_kind),
        (SyncStatus::LeftOnly, Some(SyncEntryKind::Directory), None)
            | (SyncStatus::RightOnly, None, Some(SyncEntryKind::Directory))
    )
}

fn sync_metadata(path: &Path) -> io::Result<(fs::Metadata, Option<fs::Metadata>)> {
    let entry = fs::symlink_metadata(path)?;
    if entry.is_symlink() {
        return Ok((fs::metadata(path)?, Some(entry)));
    }
    Ok((entry, None))
}

fn metadata_revision(metadata: &fs::Metadata) -> Option<String> {
    let modified = metadata.modified().ok()?;
    let size = metadata.len();
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!(
            "{size}:{modified:?}:{}:{}:{}:{}",
            metadata.dev(),
            metadata.ino(),
            metadata.ctime(),
            metadata.ctime_nsec()
        ))
    }
    #[cfg(not(unix))]
    {
        Some(format!("{size}:{modified:?}:{:?}", metadata.created().ok()))
    }
}

/// 비교의 밀리초 단위 표시와 별도로, 실제 수정 시각 정밀도와 파일 메타데이터를 보존한다.
fn file_revision(metadata: &fs::Metadata, link: Option<&fs::Metadata>) -> Option<String> {
    if !metadata.is_file() {
        return None;
    }
    let revision = metadata_revision(metadata)?;
    match link {
        Some(link) => Some(format!("{revision}|{}", metadata_revision(link)?)),
        None => Some(revision),
    }
}

fn relative_to(base: &Path, path: &Path) -> String {
    path.strip_prefix(base)
        .unwrap_or(path)
        .to_string_lossy()
        .to_string()
}

/// 폴더를 훑어 (읽은 항목, 읽지 못한 항목의 상대 경로)를 돌려준다.
/// 비교할 폴더 자체를 읽지 못하면 오류다.
fn scan_directory(
    dir_path: &str,
    show_hidden: bool,
) -> Result<(HashMap<String, FileInfo>, Vec<String>), String> {
    let mut files = HashMap::new();
    let mut skipped = Vec::new();
    let base_path = Path::new(dir_path);

    if !base_path.is_dir() {
        return Err(format!("{} is not a directory", dir_path));
    }

    let mut entries = WalkDir::new(dir_path).into_iter();

    while let Some(entry) = entries.next() {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => match error.path() {
                Some(path) if error.depth() > 0 => {
                    skipped.push(relative_to(base_path, path));
                    continue;
                }
                _ => return Err(error.to_string()),
            },
        };
        let path = entry.path();
        let abs_path_str = path.to_string_lossy().to_string();

        // Skip the base directory itself
        if path == base_path {
            continue;
        }

        let file_name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();

        // 깨진 링크 등은 대상 정보를 읽을 수 없다. 전체를 중단하지 않고 그 항목만 뺀다.
        let (metadata, link) = match sync_metadata(Path::new(&abs_path_str)) {
            Ok(metadata) => metadata,
            Err(_) => {
                let hidden = fs::symlink_metadata(&abs_path_str)
                    .map(|link| is_hidden_entry(&file_name, &link))
                    .unwrap_or_else(|_| file_name.starts_with('.'));
                if show_hidden || !hidden {
                    skipped.push(relative_to(base_path, path));
                }
                if entry.file_type().is_dir() {
                    entries.skip_current_dir();
                }
                continue;
            }
        };

        if !show_hidden && is_hidden_entry(&file_name, &metadata) {
            if entry.file_type().is_dir() {
                entries.skip_current_dir();
            }
            continue;
        }

        // Calculate relative path
        let rel_path = relative_to(base_path, path);

        let last_modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64);
        let size = metadata.len();
        let revision = file_revision(&metadata, link.as_ref());
        let kind = if entry.file_type().is_dir() {
            SyncEntryKind::Directory
        } else {
            SyncEntryKind::File
        };

        files.insert(
            rel_path,
            FileInfo {
                path: abs_path_str,
                last_modified,
                size,
                kind,
                revision,
            },
        );
    }

    Ok((files, skipped))
}

/// 대소문자나 NFC/NFD만 달라 파일시스템이 같은 항목으로 보는 이름은 왼쪽 이름으로 짝짓는다.
/// 짝짓지 않으면 양쪽 전용 항목이 되어 복사할 때 상대 파일을 덮어쓴다.
fn pair_alias_names(
    left: &str,
    left_files: &HashMap<String, FileInfo>,
    right: &str,
    right_files: &mut HashMap<String, FileInfo>,
) {
    let identities = |files: &HashMap<String, FileInfo>,
                      other: &HashMap<String, FileInfo>|
     -> HashMap<EntryId, String> {
        files
            .iter()
            .filter(|(rel, _)| !other.contains_key(*rel))
            .filter_map(|(rel, info)| Some((entry_identity(Path::new(&info.path))?, rel.clone())))
            .collect()
    };
    let right_only = identities(right_files, left_files);
    let left_only = identities(left_files, right_files);
    if right_only.is_empty() || left_only.is_empty() {
        return;
    }

    let mut renames: HashMap<String, String> = HashMap::new();
    // 왼쪽 이름을 오른쪽에서 찾고, 오른쪽 이름을 왼쪽에서 찾는다(한쪽만 대소문자를 구분할 수 있다).
    for left_rel in left_only.values() {
        if let Some(right_rel) =
            entry_identity(&Path::new(right).join(left_rel)).and_then(|id| right_only.get(&id))
        {
            renames.insert(right_rel.clone(), left_rel.clone());
        }
    }
    for right_rel in right_only.values() {
        if let Some(left_rel) =
            entry_identity(&Path::new(left).join(right_rel)).and_then(|id| left_only.get(&id))
        {
            renames.insert(right_rel.clone(), left_rel.clone());
        }
    }

    for (right_rel, left_rel) in renames {
        if let Some(info) = right_files.remove(&right_rel) {
            right_files.insert(left_rel, info);
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn compare_directories(
    left: String,
    right: String,
    show_hidden: bool,
) -> Result<CompareResult, String> {
    let (left_files, left_skipped) = scan_directory(&left, show_hidden)?;
    let (mut right_files, right_skipped) = scan_directory(&right, show_hidden)?;
    pair_alias_names(&left, &left_files, &right, &mut right_files);

    let mut skipped: Vec<SkippedEntry> = left_skipped
        .into_iter()
        .map(|rel_path| SkippedEntry {
            side: SyncSide::Left,
            rel_path,
        })
        .chain(right_skipped.into_iter().map(|rel_path| SkippedEntry {
            side: SyncSide::Right,
            rel_path,
        }))
        .collect();
    skipped.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));

    let mut result = Vec::new();
    let mut processed = std::collections::HashSet::new();

    // Process files from left directory
    for (rel_path, left_info) in left_files.iter() {
        processed.insert(rel_path.clone());

        if let Some(right_info) = right_files.get(rel_path) {
            if left_info.kind == SyncEntryKind::Directory
                && right_info.kind == SyncEntryKind::Directory
            {
                continue;
            }

            // File exists in both directories
            let status = match (left_info.last_modified, right_info.last_modified) {
                // 파일과 폴더가 엇갈리면 수정 시간으로 방향을 정하지 않는다.
                _ if left_info.kind != right_info.kind => SyncStatus::Different,
                (Some(l_time), Some(r_time)) if l_time > r_time => SyncStatus::LeftNewer,
                (Some(l_time), Some(r_time)) if l_time < r_time => SyncStatus::RightNewer,
                (Some(_), None) => SyncStatus::LeftNewer,
                (None, Some(_)) => SyncStatus::RightNewer,
                // 수정 시간이 같으면(둘 다 알 수 없는 경우 포함) 어느 쪽이 최신인지 정할 수 없다.
                _ if left_info.size == right_info.size => SyncStatus::Same,
                _ => SyncStatus::Different,
            };

            result.push(SyncItem {
                rel_path: rel_path.clone(),
                left_path: Some(left_info.path.clone()),
                right_path: Some(right_info.path.clone()),
                left_kind: Some(left_info.kind),
                right_kind: Some(right_info.kind),
                left_revision: left_info.revision.clone(),
                right_revision: right_info.revision.clone(),
                status,
            });
        } else {
            // File only in left
            result.push(SyncItem {
                rel_path: rel_path.clone(),
                left_path: Some(left_info.path.clone()),
                right_path: None,
                left_kind: Some(left_info.kind),
                right_kind: None,
                left_revision: left_info.revision.clone(),
                right_revision: None,
                status: SyncStatus::LeftOnly,
            });
        }
    }

    // Process files only in right directory
    for (rel_path, right_info) in right_files.iter() {
        if !processed.contains(rel_path) {
            result.push(SyncItem {
                rel_path: rel_path.clone(),
                left_path: None,
                right_path: Some(right_info.path.clone()),
                left_kind: None,
                right_kind: Some(right_info.kind),
                left_revision: None,
                right_revision: right_info.revision.clone(),
                status: SyncStatus::RightOnly,
            });
        }
    }

    // Sort by relative path for consistent ordering
    result.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));

    let mut filtered = Vec::with_capacity(result.len());
    let mut collapsed_roots: Vec<String> = Vec::new();

    for item in result {
        // 한쪽을 읽지 못한 경로는 반대쪽만 있는 것처럼 보여 덮어쓸 수 있으므로 양쪽 모두에서 뺀다.
        if skipped.iter().any(|entry| {
            normalize_relative_path(&entry.rel_path) == normalize_relative_path(&item.rel_path)
                || is_descendant_relative_path(&entry.rel_path, &item.rel_path)
                // 읽지 못한 항목을 품은 폴더는 통째 복사가 실패하므로 빼고, 하위 항목을 개별로 남긴다.
                || is_descendant_relative_path(&item.rel_path, &entry.rel_path)
        }) {
            continue;
        }

        if collapsed_roots
            .iter()
            .any(|ancestor| is_descendant_relative_path(ancestor, &item.rel_path))
        {
            continue;
        }

        // 종류가 엇갈린 항목의 하위 항목은 대상 쪽이 파일이라 복사할 수 없으므로 함께 뺀다.
        let kind_mismatch = matches!(
            (item.left_kind, item.right_kind),
            (Some(left_kind), Some(right_kind)) if left_kind != right_kind
        );
        if kind_mismatch || is_one_sided_directory(&item) {
            collapsed_roots.push(item.rel_path.clone());
        }

        filtered.push(item);
    }

    Ok(CompareResult {
        items: filtered,
        skipped,
    })
}

const STALE_SYNC_FILE: &str = "File changed since comparison. Compare again before synchronizing.";

fn matches_file_revision(path: &Path, expected: &str) -> bool {
    sync_metadata(path)
        .ok()
        .and_then(|(metadata, link)| file_revision(&metadata, link.as_ref()))
        .as_deref()
        == Some(expected)
}

/// 비교한 두 파일이 그대로일 때만, 대상을 폴더로 재해석하지 않고 그 경로의 파일을 교체한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn copy_sync_file(
    source_path: String,
    target_path: String,
    source_revision: String,
    target_revision: String,
) -> Result<(), String> {
    validate_fs_path(&source_path)?;
    validate_fs_path(&target_path)?;
    tokio::task::spawn_blocking(move || {
        let source = Path::new(&source_path);
        let target = Path::new(&target_path);
        let check_revisions = || {
            if !matches_file_revision(source, &source_revision)
                || !matches_file_revision(target, &target_revision)
            {
                return Err(STALE_SYNC_FILE.to_string());
            }
            Ok(())
        };

        check_revisions()?;
        if source.canonicalize().map_err(|error| error.to_string())?
            == target.canonicalize().map_err(|error| error.to_string())?
        {
            return Err(format!(
                "Source and destination are the same: {source_path}"
            ));
        }

        // 큰 파일을 임시 위치로 복사하는 동안 바뀐 내용도 덮어쓰지 않도록 교체 직전에 다시 확인한다.
        replace_file_after_check(source, target, check_revisions)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
#[path = "sync_commands_tests.rs"]
mod sync_commands_tests;
