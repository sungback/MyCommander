// 중복 파일 찾기 명령. 크기 → 앞부분 해시 → 전체 해시 순서로 후보를 좁히고, 같은 내용의 파일을 묶어 돌려준다.
// 읽기만 하며 파일을 지우거나 바꾸지 않는다. 삭제는 프런트엔드가 기존 휴지통 작업으로 처리한다.
use super::checksum::{to_hex, CancelGuard, CHECKSUM_CANCELLED};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::Emitter;
use walkdir::{DirEntry, WalkDir};

const READ_BUFFER_BYTES: usize = 1024 * 1024;
// 1단계 해시가 읽는 앞부분 크기. 이보다 작은 파일은 1단계에서 전체를 읽는다.
const PREFIX_BYTES: u64 = 64 * 1024;
// 이 크기 미만의 파일은 기본으로 찾지 않는다(빈 파일 포함).
const DEFAULT_MIN_SIZE_BYTES: u64 = 1024;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const DUPLICATES_PROGRESS_EVENT: &str = "duplicates-progress";

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFile {
    pub path: String,
    pub name: String,
    pub modified_ms: Option<u64>,
}

/// 내용이 같은 파일 묶음. 모든 파일의 크기는 `size`와 같다.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub size: u64,
    pub files: Vec<DuplicateFile>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub groups: Vec<DuplicateGroup>,
    // 크기 조건을 통과해 비교 대상이 된 파일 수
    pub scanned_files: usize,
    // 권한·읽기 오류·도중 변경으로 비교하지 못한 파일(또는 폴더) 수
    pub skipped_count: usize,
    // 그룹마다 한 개만 남길 때 줄어드는 용량
    pub wasted_bytes: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicatesProgress {
    pub job_id: String,
    // "scan" | "prefix" | "hash"
    pub stage: &'static str,
    pub files_done: usize,
    pub files_total: usize,
    pub current_name: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
}

type ProgressSink = Box<dyn Fn(DuplicatesProgress) + Send>;

struct ProgressReporter {
    sink: Option<ProgressSink>,
    state: DuplicatesProgress,
    last_emit: Option<Instant>,
}

impl ProgressReporter {
    fn new(sink: Option<ProgressSink>, job_id: String) -> Self {
        Self {
            sink,
            state: DuplicatesProgress {
                job_id,
                stage: "scan",
                files_done: 0,
                files_total: 0,
                current_name: String::new(),
                bytes_done: 0,
                bytes_total: 0,
            },
            last_emit: None,
        }
    }

    fn for_app(app: tauri::AppHandle, job_id: String) -> Self {
        let sink: ProgressSink = Box::new(move |progress| {
            let _ = app.emit(DUPLICATES_PROGRESS_EVENT, progress);
        });
        Self::new(Some(sink), job_id)
    }

    fn set_stage(&mut self, stage: &'static str, files_total: usize) {
        self.state.stage = stage;
        self.state.files_done = 0;
        self.state.files_total = files_total;
        self.state.current_name.clear();
        self.state.bytes_done = 0;
        self.state.bytes_total = 0;
        self.emit(true);
    }

    fn begin_file(&mut self, name: &str, bytes_total: u64) {
        self.state.current_name = name.to_string();
        self.state.bytes_done = 0;
        self.state.bytes_total = bytes_total;
        self.emit(false);
    }

    fn advance_bytes(&mut self, bytes: u64) {
        self.state.bytes_done += bytes;
        self.emit(false);
    }

    fn finish_file(&mut self) {
        self.state.files_done += 1;
        self.emit(false);
    }

    // 걷기 단계처럼 전체 개수를 모를 때 쓴다.
    fn count_scanned(&mut self, name: &str) {
        self.state.files_done += 1;
        self.state.current_name = name.to_string();
        self.emit(false);
    }

    // force가 아니면 간격 안에서는 건너뛴다(파일이 많거나 클 때 이벤트 폭주 방지).
    fn emit(&mut self, force: bool) {
        let Some(sink) = &self.sink else {
            return;
        };
        let due = self
            .last_emit
            .map(|last| last.elapsed() >= PROGRESS_EMIT_INTERVAL)
            .unwrap_or(true);
        if !force && !due {
            return;
        }
        self.last_emit = Some(Instant::now());
        sink(self.state.clone());
    }
}

#[derive(Clone)]
struct Candidate {
    path: PathBuf,
    size: u64,
    modified_ms: Option<u64>,
}

#[derive(Clone, Copy)]
struct ScanOptions {
    min_size_bytes: u64,
    include_hidden: bool,
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn is_hidden_entry(entry: &DirEntry) -> bool {
    entry.file_name().to_string_lossy().starts_with('.')
}

// 파일 제공자(CloudStorage, iCloud) 폴더는 내용을 읽으면 내려받기가 일어날 수 있어 들어가지 않는다.
pub(crate) fn is_provider_dir(path: &Path) -> bool {
    let lowered = path.to_string_lossy().to_lowercase();
    lowered.contains("/library/cloudstorage") || lowered.contains("/library/mobile documents")
}

fn modified_millis(metadata: &std::fs::Metadata) -> Option<u64> {
    let elapsed = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    u64::try_from(elapsed.as_millis()).ok()
}

// 같은 파일을 가리키는 하드링크는 중복으로 세지 않는다(하나를 지워도 용량이 늘지 않는다).
#[cfg(unix)]
fn hard_link_key(metadata: &std::fs::Metadata) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Some((metadata.dev(), metadata.ino()))
}

// Windows는 표준 라이브러리로 파일 ID를 얻을 수 없어 하드링크를 구분하지 않는다.
#[cfg(not(unix))]
fn hard_link_key(_metadata: &std::fs::Metadata) -> Option<(u64, u64)> {
    None
}

fn check_cancel(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        Err(CHECKSUM_CANCELLED.to_string())
    } else {
        Ok(())
    }
}

// 심볼릭 링크와 다른 볼륨은 따라가지 않고, 일반 파일 중 크기 조건을 만족하는 것만 모은다.
fn collect_candidates(
    root: &Path,
    options: ScanOptions,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
    skipped: &mut usize,
) -> Result<Vec<Candidate>, String> {
    let walker = WalkDir::new(root)
        .follow_links(false)
        .same_file_system(true)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || ((options.include_hidden || !is_hidden_entry(entry))
                    && !(entry.file_type().is_dir() && is_provider_dir(entry.path())))
        });

    let mut seen_links = std::collections::HashSet::new();
    let mut candidates = Vec::new();
    for entry in walker {
        check_cancel(cancel)?;
        let Ok(entry) = entry else {
            *skipped += 1;
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            *skipped += 1;
            continue;
        };
        let size = metadata.len();
        if size == 0 || size < options.min_size_bytes {
            continue;
        }
        if let Some(key) = hard_link_key(&metadata) {
            if !seen_links.insert(key) {
                continue;
            }
        }
        progress.count_scanned(&entry.file_name().to_string_lossy());
        candidates.push(Candidate {
            path: entry.path().to_path_buf(),
            size,
            modified_ms: modified_millis(&metadata),
        });
    }
    Ok(candidates)
}

// 파일 앞에서 limit 바이트(None이면 끝까지)를 SHA-256으로 해시하고, 실제로 읽은 바이트 수도 돌려준다.
fn hash_file(
    path: &Path,
    limit: Option<u64>,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
) -> Result<(String, u64), String> {
    // FIFO 등은 여는 순간부터 멈출 수 있으므로 열기 전에 일반 파일인지 확인한다.
    if !std::fs::metadata(path)
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("일반 파일이 아닙니다.".to_string());
    }
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; READ_BUFFER_BYTES];
    let mut total_read = 0u64;
    loop {
        check_cancel(cancel)?;
        let remaining = limit.map(|max| max - total_read);
        if remaining == Some(0) {
            break;
        }
        let want = remaining.map_or(buffer.len(), |left| left.min(buffer.len() as u64) as usize);
        let read = file
            .read(&mut buffer[..want])
            .map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total_read += read as u64;
        progress.advance_bytes(read as u64);
    }
    Ok((to_hex(&hasher.finalize()), total_read))
}

// 해시 한 단계를 후보 전체에 적용해 (크기, 해시)가 같은 것끼리 묶는다. 읽기 실패·도중 변경은 건너뛴 수에 더한다.
fn group_by_hash(
    candidates: Vec<Candidate>,
    stage: &'static str,
    limit: impl Fn(&Candidate) -> Option<u64>,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
    skipped: &mut usize,
) -> Result<HashMap<(u64, String), Vec<Candidate>>, String> {
    progress.set_stage(stage, candidates.len());
    let mut groups: HashMap<(u64, String), Vec<Candidate>> = HashMap::new();
    for candidate in candidates {
        check_cancel(cancel)?;
        let name = file_name_of(&candidate.path);
        let max_bytes = limit(&candidate);
        progress.begin_file(
            &name,
            max_bytes.map_or(candidate.size, |m| m.min(candidate.size)),
        );
        match hash_file(&candidate.path, max_bytes, cancel, progress) {
            Ok((hash, read)) => {
                // 전체를 읽는 단계에서 크기가 달라졌다면 스캔 도중 바뀐 파일이므로 제외한다.
                let expected = max_bytes.map_or(candidate.size, |m| m.min(candidate.size));
                if read == expected {
                    groups
                        .entry((candidate.size, hash))
                        .or_default()
                        .push(candidate);
                } else {
                    *skipped += 1;
                }
            }
            Err(error) if error == CHECKSUM_CANCELLED => return Err(error),
            Err(_) => *skipped += 1,
        }
        progress.finish_file();
    }
    groups.retain(|_, members| members.len() >= 2);
    Ok(groups)
}

fn find_duplicates_blocking(
    root: &Path,
    options: ScanOptions,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
) -> Result<DuplicateScanResult, String> {
    let mut skipped = 0usize;
    progress.set_stage("scan", 0);
    let candidates = collect_candidates(root, options, cancel, progress, &mut skipped)?;
    let scanned_files = candidates.len();

    // 1단계: 크기가 같은 파일만 남긴다.
    let mut by_size: HashMap<u64, Vec<Candidate>> = HashMap::new();
    for candidate in candidates {
        by_size.entry(candidate.size).or_default().push(candidate);
    }
    let same_size: Vec<Candidate> = by_size
        .into_values()
        .filter(|members| members.len() >= 2)
        .flatten()
        .collect();

    // 2단계: 앞부분 해시. PREFIX_BYTES 이하 파일은 여기서 전체를 읽어 확정한다.
    let prefix_groups = group_by_hash(
        same_size,
        "prefix",
        |_| Some(PREFIX_BYTES),
        cancel,
        progress,
        &mut skipped,
    )?;

    let mut confirmed: Vec<(u64, Vec<Candidate>)> = Vec::new();
    let mut needs_full = Vec::new();
    for ((size, _), members) in prefix_groups {
        if size <= PREFIX_BYTES {
            confirmed.push((size, members));
        } else {
            needs_full.extend(members);
        }
    }

    // 3단계: 앞부분이 같은 큰 파일만 끝까지 읽어 확정한다.
    if !needs_full.is_empty() {
        let full_groups =
            group_by_hash(needs_full, "hash", |_| None, cancel, progress, &mut skipped)?;
        for ((size, _), members) in full_groups {
            confirmed.push((size, members));
        }
    }

    let mut groups: Vec<DuplicateGroup> = confirmed
        .into_iter()
        .map(|(size, mut members)| {
            members.sort_by(|a, b| a.path.cmp(&b.path));
            DuplicateGroup {
                size,
                files: members
                    .into_iter()
                    .map(|member| DuplicateFile {
                        name: file_name_of(&member.path),
                        path: member.path.to_string_lossy().into_owned(),
                        modified_ms: member.modified_ms,
                    })
                    .collect(),
            }
        })
        .collect();
    let wasted = |group: &DuplicateGroup| group.size * (group.files.len() as u64 - 1);
    groups.sort_by(|a, b| {
        wasted(b)
            .cmp(&wasted(a))
            .then_with(|| a.files[0].path.cmp(&b.files[0].path))
    });
    let wasted_bytes = groups.iter().map(wasted).sum();

    Ok(DuplicateScanResult {
        groups,
        scanned_files,
        skipped_count: skipped,
        wasted_bytes,
    })
}

/// 폴더 아래의 중복 파일을 찾는다. 읽기 전용이며, `job_id`로 진행 이벤트와 `cancel_find_duplicates`가 작업을 가리킨다.
/// 심볼릭 링크·다른 볼륨·파일 제공자(CloudStorage) 폴더는 따라가지 않는다.
#[tauri::command(rename_all = "snake_case")]
pub async fn find_duplicate_files(
    app: tauri::AppHandle,
    root_path: String,
    min_size_bytes: Option<u64>,
    include_hidden: Option<bool>,
    job_id: String,
) -> Result<DuplicateScanResult, String> {
    let root = PathBuf::from(&root_path);
    if !root.is_dir() {
        return Err("검색할 폴더를 찾을 수 없습니다.".to_string());
    }
    // 시작 폴더 자체가 클라우드 제공자 아래이면 내려받기가 일어날 수 있어 거부한다.
    if is_provider_dir(&root) {
        return Err("클라우드 폴더에서는 중복 파일을 찾을 수 없습니다.".to_string());
    }
    let storage = super::metadata::classify_storage_paths(vec![root_path]).await?;
    if storage.first() == Some(&super::metadata::StorageKind::Provider) {
        return Err("클라우드 폴더에서는 중복 파일을 찾을 수 없습니다.".to_string());
    }

    let options = ScanOptions {
        min_size_bytes: min_size_bytes.unwrap_or(DEFAULT_MIN_SIZE_BYTES),
        include_hidden: include_hidden.unwrap_or(false),
    };
    let guard = CancelGuard::register(&job_id)?;
    let mut progress = ProgressReporter::for_app(app, job_id);
    tauri::async_runtime::spawn_blocking(move || {
        find_duplicates_blocking(&root, options, &guard.flag, &mut progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 실행 중인 중복 파일 찾기에 취소를 요청한다. 이미 끝났거나 없는 job_id는 오류 없이 무시한다.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_find_duplicates(job_id: String) -> Result<(), String> {
    super::checksum::request_cancel(&job_id)
}

#[cfg(test)]
#[path = "duplicates_tests.rs"]
mod tests;
