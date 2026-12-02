use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use rayon::{ThreadPool, ThreadPoolBuilder};

use super::compute::should_skip_directory_traversal;
use super::types::{DirectorySizeChild, DirectorySizeScanResult};
pub(super) use super::volume::*;

const SCAN_PROGRESS_INTERVAL: Duration = Duration::from_millis(200);
/// 깊은 트리에서 rayon 작업자가 훔친 작업을 자기 스택 위에서 이어 실행하므로 기본값보다 넉넉히 잡는다.
const SCAN_THREAD_STACK_SIZE: usize = 8 * 1024 * 1024;
const MIN_SCAN_THREADS: usize = 4;
/// macOS는 `getattrlistbulk`가 8스레드에서 `/System` 같은 큰 트리를 오히려 느리게 읽어(커널 경합으로 추정) 6으로 둔다.
/// (2026-10-18 warm 측정: `/System` bulk 6스레드 2.06초, 8스레드 2.89초)
#[cfg(target_os = "macos")]
const MAX_SCAN_THREADS: usize = 6;
#[cfg(not(target_os = "macos"))]
const MAX_SCAN_THREADS: usize = 8;
/// 취소된 스캔의 오류 메시지. 프런트엔드는 "cancel" 포함 여부로 취소를 판별한다.
pub(super) const SCAN_CANCELLED_MESSAGE: &str = "Directory size scan cancelled";

#[derive(Debug, Clone, Copy)]
pub(super) struct ScanProgress {
    pub size: u64,
    pub is_partial: bool,
    pub scanned_entries: usize,
    pub completed: bool,
}

/// 이 크기 이상이면서 실제 할당이 절반 미만인 파일만 sparse 파일로 본다.
/// 작은 파일이나 일반 파일의 블록 반올림 차이로 기준이 흔들리지 않게 한다.
#[cfg(unix)]
const SPARSE_FILE_MIN_LEN: u64 = 1024 * 1024 * 1024;

/// 디렉터리 합계에 더할 파일 크기.
/// 크기 기준은 모든 폴더(.app 포함)에서 겉보기 크기(apparent size, `st_size`) 하나로 통일한다.
/// 예외로 OrbStack/Docker 가상 디스크 같은 sparse 파일은 겉보기 크기(수 TB)가 아니라 실제 할당 크기를 쓴다.
#[cfg(unix)]
pub(super) fn counted_file_size(metadata: &fs::Metadata) -> u64 {
    use std::os::unix::fs::MetadataExt;

    counted_size(metadata.len(), metadata.blocks().saturating_mul(512))
}

/// `counted_file_size`의 기준을 겉보기 크기(`len`)와 할당 크기(`allocated`)로 계산한다.
#[cfg(unix)]
fn counted_size(len: u64, allocated: u64) -> u64 {
    if len < SPARSE_FILE_MIN_LEN {
        return len;
    }

    if allocated < len / 2 {
        allocated
    } else {
        len
    }
}

#[cfg(not(unix))]
pub(super) fn counted_file_size(metadata: &fs::Metadata) -> u64 {
    metadata.len()
}

/// 같은 inode를 가리키는 하드링크를 한 번만 집계하기 위한 추적기.
/// conda/pnpm처럼 하드링크를 많이 쓰는 폴더가 실제보다 크게 보이는 것을 막는다.
#[derive(Default)]
pub(super) struct HardLinkTracker {
    #[cfg(unix)]
    seen: HashSet<(u64, u64)>,
}

impl HardLinkTracker {
    /// 파일 크기를 집계해야 하면 true. 이미 집계한 하드링크면 false.
    #[cfg(unix)]
    pub(super) fn should_count(&mut self, metadata: &fs::Metadata) -> bool {
        use std::os::unix::fs::MetadataExt;

        if metadata.nlink() <= 1 {
            return true;
        }

        self.seen.insert((metadata.dev(), metadata.ino()))
    }

    #[cfg(not(unix))]
    pub(super) fn should_count(&mut self, _metadata: &fs::Metadata) -> bool {
        true
    }
}

fn unix_time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// 크기 계산 전용 스레드 수. 코어 수와 관계없이 4~8개로 제한한다(메타데이터 조회가 병목이라 너무 많으면 이득이 없다).
pub(super) fn default_scan_threads() -> usize {
    std::thread::available_parallelism()
        .map(|threads| threads.get())
        .unwrap_or(MIN_SCAN_THREADS)
        .clamp(MIN_SCAN_THREADS, MAX_SCAN_THREADS)
}

pub(super) fn build_scan_pool(threads: usize) -> Result<ThreadPool, String> {
    ThreadPoolBuilder::new()
        .num_threads(threads.max(1))
        .stack_size(SCAN_THREAD_STACK_SIZE)
        .thread_name(|index| format!("dir-size-{index}"))
        .build()
        .map_err(|e| e.to_string())
}

/// `sysinfo`가 쓰는 rayon 전역 풀과 분리한 로컬 경로 크기 계산 전용 풀.
fn shared_scan_pool() -> Option<&'static ThreadPool> {
    static POOL: OnceLock<Option<ThreadPool>> = OnceLock::new();
    POOL.get_or_init(|| build_scan_pool(default_scan_threads()).ok())
        .as_ref()
}

/// 항목 메타데이터를 링크를 따라가지 않고 읽는다.
/// Unix는 디렉터리 기준 상대 조회(fstatat)라 전체 경로 조회보다 빠르다.
/// Windows는 목록 조회(`FindNextFileW`) 때 받은 값을 그대로 써서 파일마다 열고 닫는 호출이 없다.
/// 대신 쓰는 중인 파일의 크기는 NTFS 디렉터리 항목이 갱신될 때(보통 파일을 닫을 때)까지 늦게 반영된다.
/// (2026-10-25 결정: 속도를 위해 이 지연을 받아들인다. 이전에는 파일마다 `symlink_metadata`로 다시 조회했다.)
pub(super) fn entry_metadata(entry: &fs::DirEntry) -> std::io::Result<fs::Metadata> {
    entry.metadata()
}

struct Cancelled;

/// 디렉터리 항목을 읽는 방식.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum DirectoryListing {
    /// `read_dir` + 항목마다 메타데이터 조회. macOS 외 플랫폼의 기본이다.
    /// macOS에서는 일괄 조회를 지원하지 않는 디렉터리를 이 방식으로 다시 읽고, 이 값 자체는 비교 테스트·측정에서만 쓴다.
    #[cfg_attr(all(target_os = "macos", not(test)), allow(dead_code))]
    Std,
    /// macOS `getattrlistbulk`로 디렉터리마다 일괄 조회(`bulk_listing.rs`).
    #[cfg(target_os = "macos")]
    Bulk,
}

impl DirectoryListing {
    pub(super) fn platform_default() -> Self {
        #[cfg(target_os = "macos")]
        {
            Self::Bulk
        }
        #[cfg(not(target_os = "macos"))]
        {
            Self::Std
        }
    }
}

/// 하드링크 파일 하나: (dev, ino, 집계할 크기). 스캔이 끝난 뒤 (dev, ino)로 한 번만 더한다.
type HardLinkRecord = (u64, u64, u64);

#[cfg(unix)]
fn hard_link_record(metadata: &fs::Metadata) -> Option<HardLinkRecord> {
    use std::os::unix::fs::MetadataExt;

    (metadata.nlink() > 1).then(|| (metadata.dev(), metadata.ino(), counted_file_size(metadata)))
}

#[cfg(not(unix))]
fn hard_link_record(_metadata: &fs::Metadata) -> Option<HardLinkRecord> {
    None
}

/// 하위 폴더 결과를 기록할 최대 깊이(스캔 루트의 바로 아래가 1).
pub(super) const MAX_RECORDED_CHILD_DEPTH: usize = 2;
/// 스캔 하나가 돌려주는 하위 폴더 결과의 최대 개수. 넘치면 큰 폴더부터 남긴다.
pub(super) const MAX_RECORDED_CHILDREN: usize = 2_000;

/// 디렉터리 하나의 하위 트리 통계. 하위 폴더 결과가 그 폴더만 따로 계산한 값과 같도록
/// 루트 전체 값이 아니라 하위 트리마다 따로 모은다.
#[derive(Default)]
struct SubtreeStats {
    /// 하드링크를 뺀 파일 크기 합계
    size: u64,
    hard_links: Vec<HardLinkRecord>,
    scanned_entries: usize,
    error_count: usize,
    inaccessible_count: usize,
    children: Vec<DirectorySizeChild>,
}

impl SubtreeStats {
    fn merge(mut self, mut other: Self) -> Self {
        self.size = self.size.saturating_add(other.size);
        if self.hard_links.len() < other.hard_links.len() {
            std::mem::swap(&mut self.hard_links, &mut other.hard_links);
        }
        self.hard_links.append(&mut other.hard_links);
        self.scanned_entries = self.scanned_entries.saturating_add(other.scanned_entries);
        self.error_count = self.error_count.saturating_add(other.error_count);
        self.inaccessible_count = self
            .inaccessible_count
            .saturating_add(other.inaccessible_count);
        self.children.append(&mut other.children);
        self
    }

    fn has_hard_links(&self) -> bool {
        !self.hard_links.is_empty()
    }

    /// 하드링크를 (dev, ino) 기준으로 한 번만 더한 하위 트리 전체 크기.
    fn total_size(&self) -> u64 {
        self.size
            .saturating_add(unique_hard_link_size(&self.hard_links))
    }

    /// 권한 부족은 다시 계산해도 같으므로 partial이 아니라 접근 불가 개수로 센다.
    /// (partial은 재스캔 대상이라 Windows `C:\Users` 등에서 "+" 표시가 풀리지 않는 문제가 있었다.)
    fn record_error(&mut self, error: &std::io::Error) {
        if error.kind() == std::io::ErrorKind::PermissionDenied {
            self.inaccessible_count = self.inaccessible_count.saturating_add(1);
        } else {
            self.error_count = self.error_count.saturating_add(1);
        }
    }
}

/// 여러 작업자가 함께 쓰는 스캔 상태. 원자 변수는 진행 표시용이다.
/// `size`에는 하드링크 파일을 넣지 않는다(중복 제거 전이라 진행값이 최종값을 넘지 않게 한다).
struct ParallelScan<'a> {
    cancel_flag: &'a AtomicBool,
    listing: DirectoryListing,
    volume: VolumeBoundary,
    size: AtomicU64,
    scanned_entries: AtomicUsize,
    is_partial: AtomicBool,
}

impl<'a> ParallelScan<'a> {
    fn new(
        cancel_flag: &'a AtomicBool,
        listing: DirectoryListing,
        root_metadata: &fs::Metadata,
    ) -> Self {
        Self {
            cancel_flag,
            listing,
            volume: VolumeBoundary::new(root_metadata),
            size: AtomicU64::new(0),
            scanned_entries: AtomicUsize::new(0),
            is_partial: AtomicBool::new(false),
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancel_flag.load(Ordering::Relaxed)
    }

    fn record_error(&self, stats: &mut SubtreeStats, error: &std::io::Error) {
        stats.record_error(error);
        if error.kind() != std::io::ErrorKind::PermissionDenied {
            self.is_partial.store(true, Ordering::Relaxed);
        }
    }

    fn progress(&self, completed: bool) -> ScanProgress {
        ScanProgress {
            size: self.size.load(Ordering::Relaxed),
            is_partial: self.is_partial.load(Ordering::Relaxed),
            scanned_entries: self.scanned_entries.load(Ordering::Relaxed),
            completed,
        }
    }

    /// 디렉터리 하나를 읽고 하위 디렉터리는 병렬로 처리해 하위 트리 통계를 돌려준다.
    /// `depth`는 스캔 루트로부터의 깊이(루트는 0)이며, 1~`MAX_RECORDED_CHILD_DEPTH`인 폴더는 결과를 기록한다.
    fn scan_dir(&self, path: &Path, depth: usize) -> Result<SubtreeStats, Cancelled> {
        if self.is_cancelled() {
            return Err(Cancelled);
        }

        let mut stats = SubtreeStats::default();
        let subdirs = self.read_entries(path, &mut stats)?;
        let nested = subdirs
            .into_par_iter()
            .map(|subdir| self.scan_dir(&subdir, depth + 1))
            .try_reduce(SubtreeStats::default, |left, right| Ok(left.merge(right)))?;
        let mut stats = stats.merge(nested);

        if (1..=MAX_RECORDED_CHILD_DEPTH).contains(&depth) {
            // 이름이 UTF-8이 아니면 프런트엔드 경로 키와 맞출 수 없으므로 기록하지 않는다.
            if let Some(path) = path.to_str() {
                stats.children.push(DirectorySizeChild {
                    path: path.to_string(),
                    size: stats.total_size(),
                    is_partial: stats.error_count > 0,
                    inaccessible_count: stats.inaccessible_count,
                    has_hard_links: stats.has_hard_links(),
                    depth,
                });
            }
        }

        Ok(stats)
    }

    /// 파일 하나를 집계한다. 하드링크(`hard_link`가 Some)는 끝에서 (dev, ino)로 한 번만 더한다.
    fn record_file(&self, stats: &mut SubtreeStats, size: u64, hard_link: Option<HardLinkRecord>) {
        match hard_link {
            Some(record) => stats.hard_links.push(record),
            None => {
                stats.size = stats.size.saturating_add(size);
                self.size.fetch_add(size, Ordering::Relaxed);
            }
        }
    }

    fn record_entry(&self, stats: &mut SubtreeStats) {
        stats.scanned_entries = stats.scanned_entries.saturating_add(1);
        self.scanned_entries.fetch_add(1, Ordering::Relaxed);
    }

    /// 디렉터리 항목을 모두 처리하고 내려갈 하위 디렉터리 목록을 돌려준다.
    /// 디렉터리 핸들은 이 함수가 끝나면 닫힌다. 하위로 내려가는 동안 열어 두면
    /// 병렬 작업에서 열린 파일 수가 깊이 × 분기 수만큼 늘어 한도(EMFILE)에 걸릴 수 있다.
    fn read_entries(
        &self,
        path: &Path,
        stats: &mut SubtreeStats,
    ) -> Result<Vec<PathBuf>, Cancelled> {
        match self.listing {
            #[cfg(target_os = "macos")]
            DirectoryListing::Bulk => match self.read_entries_bulk(path, stats)? {
                Some(subdirs) => Ok(subdirs),
                None => self.read_entries_std(path, stats),
            },
            DirectoryListing::Std => self.read_entries_std(path, stats),
        }
    }

    /// `getattrlistbulk`로 읽는다. 파일시스템이 일괄 조회를 지원하지 않아 항목을 하나도 못 읽었으면
    /// None을 돌려 `read_dir`로 다시 읽게 한다.
    #[cfg(target_os = "macos")]
    fn read_entries_bulk(
        &self,
        path: &Path,
        stats: &mut SubtreeStats,
    ) -> Result<Option<Vec<PathBuf>>, Cancelled> {
        use super::bulk_listing::{is_unsupported_error, list_directory, BulkEntryKind};
        use std::ffi::OsStr;
        use std::ops::ControlFlow;
        use std::os::unix::ffi::OsStrExt;

        let entries_before = stats.scanned_entries;
        let mut subdirs = Vec::new();
        let outcome = list_directory(path, |entry| {
            if self.is_cancelled() {
                return ControlFlow::Break(());
            }
            self.record_entry(stats);

            if let Some(errno) = entry.error {
                self.record_error(stats, &std::io::Error::from_raw_os_error(errno));
                return ControlFlow::Continue(());
            }

            match entry.kind {
                BulkEntryKind::File {
                    len,
                    allocated,
                    link_count,
                    dev,
                    file_id,
                } => {
                    let size = counted_size(len, allocated);
                    let hard_link = (link_count > 1).then_some((dev, file_id, size));
                    self.record_file(stats, size, hard_link);
                }
                // 마운트 지점은 일괄 조회에서 덮인 디렉터리의 장치 번호로 보일 수 있어 따로 확인한다.
                BulkEntryKind::Dir {
                    dev,
                    is_mount_point,
                } if !is_mount_point && self.volume.contains_dev(dev) => {
                    let child = path.join(OsStr::from_bytes(entry.name));
                    if !is_data_volume_mirror(&child) {
                        subdirs.push(child);
                    }
                }
                BulkEntryKind::Dir { .. } | BulkEntryKind::Other => {}
            }
            ControlFlow::Continue(())
        });

        match outcome {
            Ok(ControlFlow::Continue(())) => Ok(Some(subdirs)),
            Ok(ControlFlow::Break(())) => Err(Cancelled),
            Err(e) if stats.scanned_entries == entries_before && is_unsupported_error(&e) => {
                Ok(None)
            }
            Err(e) => {
                self.record_error(stats, &e);
                Ok(Some(subdirs))
            }
        }
    }

    fn read_entries_std(
        &self,
        path: &Path,
        stats: &mut SubtreeStats,
    ) -> Result<Vec<PathBuf>, Cancelled> {
        let entries = match fs::read_dir(path) {
            Ok(entries) => entries,
            Err(e) => {
                self.record_error(stats, &e);
                return Ok(Vec::new());
            }
        };

        let mut subdirs = Vec::new();
        for entry in entries {
            if self.is_cancelled() {
                return Err(Cancelled);
            }

            let entry = match entry {
                Ok(entry) => entry,
                Err(e) => {
                    self.record_error(stats, &e);
                    continue;
                }
            };
            self.record_entry(stats);

            let metadata = match entry_metadata(&entry) {
                Ok(metadata) => metadata,
                Err(e) => {
                    self.record_error(stats, &e);
                    continue;
                }
            };

            if metadata.is_file() {
                self.record_file(
                    stats,
                    counted_file_size(&metadata),
                    hard_link_record(&metadata),
                );
                continue;
            }

            if should_skip_directory_traversal(&metadata) || !self.volume.contains(&metadata) {
                continue;
            }

            if metadata.is_dir() {
                let child = entry.path();
                if !is_data_volume_mirror(&child) {
                    subdirs.push(child);
                }
            }
        }

        Ok(subdirs)
    }
}

/// 기록할 하위 폴더 결과를 큰 폴더부터 `cap`개까지 남긴다.
pub(super) fn select_recorded_children(
    mut children: Vec<DirectorySizeChild>,
    cap: usize,
) -> Vec<DirectorySizeChild> {
    children.sort_by_key(|child| std::cmp::Reverse(child.size));
    children.truncate(cap);
    children
}

pub(crate) fn scan_path_size_with_progress<F>(
    path: &str,
    cancel_flag: &AtomicBool,
    emit_progress: F,
) -> Result<DirectorySizeScanResult, String>
where
    F: FnMut(ScanProgress),
{
    if is_network_filesystem(Path::new(path)) {
        // 네트워크 파일시스템은 동시 요청이 오히려 느리므로 스레드 하나로 돈다.
        // 스캔마다 풀을 따로 만들어, 한 공유 폴더가 멈춰도 다른 스캔이 기다리지 않게 한다.
        let pool = build_scan_pool(1).ok();
        return scan_path_size_with_pool(path, cancel_flag, emit_progress, pool.as_ref());
    }

    scan_path_size_with_pool(path, cancel_flag, emit_progress, shared_scan_pool())
}

/// `pool`에서 스캔한다. `None`이면 rayon 전역 풀을 쓴다(전용 풀 생성에 실패한 경우).
pub(super) fn scan_path_size_with_pool<F>(
    path: &str,
    cancel_flag: &AtomicBool,
    emit_progress: F,
    pool: Option<&ThreadPool>,
) -> Result<DirectorySizeScanResult, String>
where
    F: FnMut(ScanProgress),
{
    scan_path_size_with_listing(
        path,
        cancel_flag,
        emit_progress,
        pool,
        DirectoryListing::platform_default(),
    )
}

/// 항목 읽기 방식을 지정해 스캔한다. 두 방식의 결과 비교 테스트와 측정에서 쓴다.
pub(super) fn scan_path_size_with_listing<F>(
    path: &str,
    cancel_flag: &AtomicBool,
    mut emit_progress: F,
    pool: Option<&ThreadPool>,
    listing: DirectoryListing,
) -> Result<DirectorySizeScanResult, String>
where
    F: FnMut(ScanProgress),
{
    let started_at_ms = unix_time_ms();
    let target = Path::new(path);
    let metadata = fs::symlink_metadata(target).map_err(|e| e.to_string())?;
    let mut result = DirectorySizeScanResult {
        size: 0,
        is_partial: false,
        scanned_entries: 0,
        error_count: 0,
        inaccessible_count: 0,
        has_hard_links: false,
        started_at_ms,
        children: Vec::new(),
    };

    if metadata.is_file() {
        result.size = counted_file_size(&metadata);
        result.scanned_entries = 1;
    } else if should_skip_directory_traversal(&metadata) {
        result.is_partial = true;
        result.error_count = 1;
    } else if metadata.is_dir() {
        let scan = ParallelScan::new(cancel_flag, listing, &metadata);
        let stats = run_with_progress(&scan, target, pool, &mut emit_progress)?;
        result.size = stats.total_size();
        result.is_partial = stats.error_count > 0;
        result.scanned_entries = stats.scanned_entries;
        result.error_count = stats.error_count;
        result.inaccessible_count = stats.inaccessible_count;
        result.has_hard_links = stats.has_hard_links();
        result.children = select_recorded_children(stats.children, MAX_RECORDED_CHILDREN);
    }

    emit_progress(ScanProgress {
        size: result.size,
        is_partial: result.is_partial,
        scanned_entries: result.scanned_entries,
        completed: true,
    });
    Ok(result)
}

/// 작업자 풀에서 스캔하는 동안 호출 스레드는 진행 이벤트만 보낸다.
/// `emit_progress`는 Send가 아닐 수 있어 작업자 스레드에서 부르지 않는다.
fn run_with_progress<F>(
    scan: &ParallelScan<'_>,
    root: &Path,
    pool: Option<&ThreadPool>,
    emit_progress: &mut F,
) -> Result<SubtreeStats, String>
where
    F: FnMut(ScanProgress),
{
    std::thread::scope(|scope| {
        let (result_tx, result_rx) = mpsc::channel();
        scope.spawn(move || {
            let outcome = match pool {
                Some(pool) => pool.install(|| scan.scan_dir(root, 0)),
                None => scan.scan_dir(root, 0),
            };
            let _ = result_tx.send(outcome);
        });

        loop {
            match result_rx.recv_timeout(SCAN_PROGRESS_INTERVAL) {
                Ok(Ok(stats)) => return Ok(stats),
                Ok(Err(Cancelled)) => return Err(SCAN_CANCELLED_MESSAGE.to_string()),
                Err(mpsc::RecvTimeoutError::Timeout) => emit_progress(scan.progress(false)),
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err("Directory size scan worker stopped unexpectedly".to_string())
                }
            }
        }
    })
}

fn unique_hard_link_size(records: &[HardLinkRecord]) -> u64 {
    let mut seen = HashSet::with_capacity(records.len());
    records
        .iter()
        .filter(|(dev, ino, _)| seen.insert((*dev, *ino)))
        .fold(0_u64, |total, (_, _, size)| total.saturating_add(*size))
}
