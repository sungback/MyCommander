// 제한된 깊이·항목 수로 폴더 크기를 빠르게 추정한다(정확 계산은 별도 스캔 경로).
use std::fs;
use std::path::Path;

use super::scan::{
    counted_file_size, entry_metadata, is_data_volume_mirror, HardLinkTracker, VolumeBoundary,
};
use super::types::DirectorySizeEstimate;

// 호출자가 값을 주지 않을 때의 기본 한도. 요청값은 아래 MAX_* 상한으로 다시 제한한다.
pub(super) const DEFAULT_ESTIMATE_MAX_DEPTH: usize = 1;
pub(super) const DEFAULT_ESTIMATE_MAX_ENTRIES: usize = 200;
const MAX_ESTIMATE_DEPTH: usize = 4;
const MAX_ESTIMATE_ENTRIES: usize = 5_000;

/// `path`의 크기를 깊이·항목 수 한도 안에서 추정한다. 한도·권한·심볼릭 링크 때문에 다 보지 못하면 `is_partial`이 true이다.
pub(crate) fn estimate_path_size(
    path: &str,
    max_depth: usize,
    max_entries: usize,
) -> Result<DirectorySizeEstimate, String> {
    let target = Path::new(path);
    let metadata = fs::symlink_metadata(target).map_err(|e| e.to_string())?;
    let max_depth = max_depth.min(MAX_ESTIMATE_DEPTH);
    let max_entries = max_entries.clamp(1, MAX_ESTIMATE_ENTRIES);
    let mut estimate = DirectorySizeEstimate {
        size: 0,
        is_partial: false,
        scanned_entries: 0,
    };

    if metadata.is_file() {
        estimate.size = counted_file_size(&metadata);
        estimate.scanned_entries = 1;
        return Ok(estimate);
    }

    // 최상위 경로 자체가 심볼릭 링크/재분석 지점이면 따라가지 않고 크기를 모르는 상태(partial)로 둔다.
    if should_skip_directory_traversal(&metadata) {
        estimate.is_partial = true;
        estimate.scanned_entries = 1;
        return Ok(estimate);
    }

    if !metadata.is_dir() {
        return Ok(estimate);
    }

    let mut hard_links = HardLinkTracker::default();
    let volume = VolumeBoundary::new(&metadata);
    scan_estimate_dir(
        target,
        0,
        max_depth,
        max_entries,
        &mut estimate,
        &mut hard_links,
        &volume,
    );
    Ok(estimate)
}

// 링크를 따라가면 순환·다른 볼륨 순회·중복 계산이 생길 수 있어 내려가지 않는다.
pub(super) fn should_skip_directory_traversal(metadata: &fs::Metadata) -> bool {
    metadata.file_type().is_symlink() || is_windows_reparse_point(metadata)
}

#[cfg(target_os = "windows")]
fn is_windows_reparse_point(metadata: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;

    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

// Windows 외 플랫폼에는 재분석 지점 개념이 없다.
#[cfg(not(target_os = "windows"))]
fn is_windows_reparse_point(_metadata: &fs::Metadata) -> bool {
    false
}

fn scan_estimate_dir(
    path: &Path,
    depth: usize,
    max_depth: usize,
    max_entries: usize,
    estimate: &mut DirectorySizeEstimate,
    hard_links: &mut HardLinkTracker,
    volume: &VolumeBoundary,
) {
    if estimate.scanned_entries >= max_entries {
        estimate.is_partial = true;
        return;
    }

    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(_) => {
            estimate.is_partial = true;
            return;
        }
    };

    for entry in entries {
        if estimate.scanned_entries >= max_entries {
            estimate.is_partial = true;
            break;
        }

        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                estimate.is_partial = true;
                continue;
            }
        };

        estimate.scanned_entries += 1;
        let metadata = match entry_metadata(&entry) {
            Ok(metadata) => metadata,
            Err(_) => {
                estimate.is_partial = true;
                continue;
            }
        };

        // 하드링크는 한 번만 센다(중복 합산 방지).
        if metadata.is_file() {
            if hard_links.should_count(&metadata) {
                estimate.size = estimate.size.saturating_add(counted_file_size(&metadata));
            }
            continue;
        }

        if should_skip_directory_traversal(&metadata) {
            estimate.is_partial = true;
            continue;
        }

        // 다른 볼륨이나 macOS 데이터 볼륨 미러(firmlink)는 건너뛴다. 같은 데이터를 이중으로 세지 않기 위해서이다.
        if !volume.contains(&metadata) || is_data_volume_mirror(&entry.path()) {
            continue;
        }

        if metadata.is_dir() {
            // 깊이 한도에 닿은 하위 폴더는 내용을 세지 못하므로 추정값이 하한이 된다.
            if depth >= max_depth {
                estimate.is_partial = true;
                continue;
            }

            scan_estimate_dir(
                &entry.path(),
                depth + 1,
                max_depth,
                max_entries,
                estimate,
                hard_links,
                volume,
            );
        }
    }
}
