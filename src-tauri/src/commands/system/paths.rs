//! 경로 해석(탐색용 표시 경로)과 경로가 속한 볼륨의 여유 공간 조회 명령.

use super::super::path_display::path_to_display_string;
use std::path::{Path, PathBuf};

#[cfg(target_os = "windows")]
use std::os::windows::ffi::OsStrExt;
#[cfg(not(target_os = "windows"))]
use sysinfo::Disks;
#[cfg(target_os = "windows")]
use windows::core::PCWSTR;
#[cfg(target_os = "windows")]
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

/// 사용자 홈 디렉터리를 표시용 문자열로 돌려준다.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_home_dir() -> Result<String, String> {
    dirs::home_dir()
        .map(|path| path_to_display_string(&path))
        .ok_or_else(|| "Could not find home directory".to_string())
}

/// 탐색용 경로 확인. 존재하지 않으면 오류를 돌려주고, 파일시스템 접근이 블로킹이라 별도 스레드에서 실행한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn resolve_path(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);

    tokio::task::spawn_blocking(move || resolve_path_for_navigation(&path))
        .await
        .map_err(|error| error.to_string())?
}

/// 경로가 속한 볼륨의 여유 공간(바이트). 전송 전 공간 부족 경고에 쓴다.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_available_space(path: String) -> Result<u64, String> {
    let path = PathBuf::from(path);

    tokio::task::spawn_blocking(move || get_available_space_for_path(&path))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn get_available_space_for_path(path: &Path) -> Result<u64, String> {
    let resolved_path = resolve_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        get_available_space_for_windows_path(&resolved_path)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let disks = Disks::new_with_refreshed_list();

        // 마운트 지점이 중첩될 수 있으므로 경로를 포함하는 것 중 가장 긴(가장 구체적인) 마운트를 고른다.
        disks
            .list()
            .iter()
            .filter(|disk| resolved_path.starts_with(disk.mount_point()))
            .max_by_key(|disk| disk.mount_point().to_string_lossy().len())
            .map(|disk| disk.available_space())
            .ok_or_else(|| {
                format!(
                    "Could not find a mounted volume for {}",
                    resolved_path.display()
                )
            })
    }
}

fn resolve_path_for_navigation(path: &Path) -> Result<String, String> {
    if !path.exists() {
        return Err(format!("{} does not exist", path.display()));
    }

    // canonicalize가 실패해도 존재는 확인했으므로 원본 경로를 그대로 쓴다.
    let resolved_path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());

    Ok(path_to_display_string(&resolved_path))
}

#[cfg(target_os = "windows")]
fn get_available_space_for_windows_path(path: &Path) -> Result<u64, String> {
    let path_str = path_to_display_string(path);
    let wide_path: Vec<u16> = std::ffi::OsStr::new(&path_str)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_bytes = 0_u64;

    // wide_path는 NUL로 끝나는 UTF-16이며 호출이 끝날 때까지 살아 있어야 한다.
    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide_path.as_ptr()),
            Some(&mut free_bytes as *mut u64),
            None,
            None,
        )
    }
    .map(|_| free_bytes)
    .map_err(|error| {
        format!(
            "Failed to get available space for {}: {error}",
            path.display()
        )
    })
}

/// 아직 없는 경로(새로 만들 대상 등)는 존재하는 가장 가까운 상위 경로로 올라가 볼륨을 판단한다.
pub(crate) fn resolve_existing_path(path: &Path) -> Result<PathBuf, String> {
    let mut candidate = path;

    loop {
        if candidate.exists() {
            return match candidate.canonicalize() {
                Ok(path) => Ok(path),
                Err(_) => Ok(candidate.to_path_buf()),
            };
        }

        candidate = candidate.parent().ok_or_else(|| {
            format!(
                "Could not resolve an existing volume path for {}",
                path.display()
            )
        })?;
    }
}
