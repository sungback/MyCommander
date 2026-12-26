#[cfg(test)]
mod bench;
#[cfg(target_os = "macos")]
mod bulk_listing;
mod compute;
mod scan;
mod shared_scan;
mod types;
mod volume;

pub use shared_scan::DirSizeScanState;
pub use types::{DirectorySizeEstimate, DirectorySizeProgress, DirectorySizeScanResult};
pub(crate) use volume::is_network_filesystem;

use compute::{DEFAULT_ESTIMATE_MAX_DEPTH, DEFAULT_ESTIMATE_MAX_ENTRIES};
use tauri::{AppHandle, Emitter};

pub async fn estimate_dir_size(
    path: String,
    max_depth: Option<usize>,
    max_entries: Option<usize>,
) -> Result<DirectorySizeEstimate, String> {
    tokio::task::spawn_blocking(move || {
        compute::estimate_path_size(
            &path,
            max_depth.unwrap_or(DEFAULT_ESTIMATE_MAX_DEPTH),
            max_entries.unwrap_or(DEFAULT_ESTIMATE_MAX_ENTRIES),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn scan_dir_size(
    app: AppHandle,
    state: DirSizeScanState,
    path: String,
    scan_id: String,
) -> Result<DirectorySizeScanResult, String> {
    shared_scan::run_shared_scan(
        state,
        path,
        scan_id,
        |path, cancel_flag, emit_progress| {
            scan::scan_path_size_with_progress(path, cancel_flag, emit_progress)
        },
        move |scan_id, path, progress| {
            let _ = app.emit(
                "dir-size-progress",
                DirectorySizeProgress {
                    scan_id: scan_id.to_string(),
                    path: path.to_string(),
                    size: progress.size,
                    is_partial: progress.is_partial,
                    scanned_entries: progress.scanned_entries,
                    completed: progress.completed,
                },
            );
        },
    )
    .await
}

pub fn cancel_dir_size_scan(state: DirSizeScanState, scan_id: String) -> Result<(), String> {
    state.cancel(&scan_id);
    Ok(())
}

/// 복사·이동 전 공간 확인용 크기 계산. 공유 레지스트리·패널 진행 이벤트·크기 캐시를 거치지 않는다.
/// `on_progress`는 약 200ms마다 지금까지 센 크기를 받는다. 하드링크를 빼고 센 값이라 최종값을 넘지 않는다.
pub(crate) fn scan_path_size_for_space_check(
    path: &str,
    cancel_flag: &std::sync::atomic::AtomicBool,
    mut on_progress: impl FnMut(u64),
) -> Result<u64, String> {
    scan::scan_path_size_with_progress(path, cancel_flag, |progress| on_progress(progress.size))
        .map(|result| result.size)
}

#[cfg(test)]
mod tests;
