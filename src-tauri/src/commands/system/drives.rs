//! 마운트된 드라이브 목록 조회와 꺼내기(eject). 플랫폼별로 수집 방식이 다르다.

use serde::Serialize;

#[cfg(not(target_os = "windows"))]
use std::path::Path;
#[cfg(target_os = "windows")]
use std::{os::windows::ffi::OsStrExt, path::Path};
#[cfg(not(target_os = "windows"))]
use sysinfo::{Disk, Disks};

#[cfg(target_os = "windows")]
use windows::core::PCWSTR;
#[cfg(target_os = "windows")]
use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetLogicalDrives};

/// 드라이브 한 항목. device_type은 "system" | "external" | "network" | "disk-image" | "volume" 중 하나다.
#[derive(Serialize)]
pub struct DriveInfo {
    mount_point: String,
    name: String,
    #[serde(rename = "type")]
    device_type: String,
    icon: String,
    #[serde(rename = "isEjectable")]
    is_ejectable: bool,
    #[serde(rename = "availableSpace")]
    // 남은 용량(바이트). 알 수 없으면 None.
    available_space: Option<u64>,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_drives() -> Result<Vec<DriveInfo>, String> {
    Ok(collect_drives())
}

/// Ejects or unmounts a drive that `get_drives` reports as ejectable.
///
/// The target must match a listed drive, so the system root and paths outside
/// `/Volumes/` are rejected. Ejecting is never forced; a busy volume fails.
#[tauri::command(rename_all = "snake_case")]
pub async fn eject_drive(mount_point: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || eject_drive_blocking(&mount_point))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "macos"))]
fn eject_drive_blocking(_mount_point: &str) -> Result<(), String> {
    Err("Ejecting drives is only supported on macOS.".to_string())
}

#[cfg(target_os = "macos")]
fn eject_drive_blocking(mount_point: &str) -> Result<(), String> {
    let drive = collect_drives()
        .into_iter()
        .find(|drive| drive.mount_point == mount_point && drive.is_ejectable)
        .ok_or_else(|| format!("{mount_point} is not an ejectable drive."))?;

    let output = std::process::Command::new("diskutil")
        .args(eject_diskutil_args(&drive.device_type, &drive.mount_point))
        .output()
        .map_err(|error| error.to_string())?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(if !stderr.is_empty() {
        stderr
    } else if !stdout.is_empty() {
        stdout
    } else {
        format!("Failed to eject {}", drive.name)
    })
}

/// Disk images and external disks are ejected whole; network and other
/// volumes are only unmounted.
#[cfg(target_os = "macos")]
fn eject_diskutil_args(device_type: &str, mount_point: &str) -> [String; 2] {
    let action = match device_type {
        "disk-image" | "external" => "eject",
        _ => "unmount",
    };
    [action.to_string(), mount_point.to_string()]
}

fn collect_drives() -> Vec<DriveInfo> {
    let mut drives = Vec::new();

    // Windows는 논리 드라이브 문자를 모두 "system" 타입(꺼내기 불가)으로 보고한다.
    #[cfg(target_os = "windows")]
    {
        let mask = unsafe { GetLogicalDrives() };
        for index in 0..26 {
            if (mask & (1 << index)) != 0 {
                let letter = (b'A' + index as u8) as char;
                let path = format!("{}:\\", letter);
                drives.push(DriveInfo {
                    mount_point: path.clone(),
                    name: format!("Local Disk ({}:)", letter),
                    device_type: "system".to_string(),
                    icon: "drive".to_string(),
                    is_ejectable: false,
                    available_space: get_windows_available_space(&path),
                });
            }
        }
    }

    // macOS/Linux는 sysinfo 디스크 목록에서 필터링해 만든다.
    #[cfg(target_os = "macos")]
    {
        let disks = Disks::new_with_refreshed_list();
        for disk in disks.list() {
            if let Some(info) = build_unix_drive_info(disk) {
                drives.push(info);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let disks = Disks::new_with_refreshed_list();
        for disk in disks.list() {
            if let Some(info) = build_unix_drive_info(disk) {
                drives.push(info);
            }
        }
    }

    sort_drives(&mut drives);
    drives
}

#[cfg(target_os = "windows")]
fn get_windows_available_space(path: &str) -> Option<u64> {
    let wide_path: Vec<u16> = Path::new(path)
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_bytes = 0_u64;

    // wide_path는 NUL로 끝나야 하고, PCWSTR 포인터를 쓰는 호출이 끝날 때까지 살아 있어야 한다.
    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide_path.as_ptr()),
            Some(&mut free_bytes as *mut u64),
            None,
            None,
        )
    }
    .ok()?;

    Some(free_bytes)
}

#[cfg(not(target_os = "windows"))]
fn build_unix_drive_info(disk: &Disk) -> Option<DriveInfo> {
    let mount_point = disk.mount_point().to_string_lossy().to_string();
    let file_system = disk.file_system().to_string_lossy().to_lowercase();

    #[cfg(target_os = "macos")]
    // macOS는 "/"와 /Volumes 아래만 보여 주고 시스템 내부 마운트는 제외한다.
    if mount_point != "/" && !mount_point.starts_with("/Volumes/") {
        return None;
    }

    #[cfg(target_os = "linux")]
    // Linux는 루트와 이동식 디스크만 보여 준다.
    if mount_point != "/" && !disk.is_removable() {
        return None;
    }

    let name = drive_name_for_mount(&mount_point, disk);
    let is_network = is_network_file_system(&file_system);
    // 읽기 전용으로 /Volumes에 마운트된 것은 디스크 이미지로 보는 휴리스틱이다.
    let is_disk_image =
        cfg!(target_os = "macos") && disk.is_read_only() && mount_point.starts_with("/Volumes/");

    // 판별 순서가 중요하다: 루트 -> 네트워크 -> 디스크 이미지 -> 이동식 -> 그 외.
    let (device_type, icon, is_ejectable) = if mount_point == "/" {
        ("system", "mac", false)
    } else if is_network {
        ("network", "network", true)
    } else if is_disk_image {
        ("disk-image", "disc", true)
    } else if disk.is_removable() {
        ("external", "usb", true)
    } else {
        (
            "volume",
            "drive",
            cfg!(target_os = "macos") && mount_point.starts_with("/Volumes/"),
        )
    };

    Some(DriveInfo {
        mount_point,
        name,
        device_type: device_type.to_string(),
        icon: icon.to_string(),
        is_ejectable,
        available_space: Some(disk.available_space()),
    })
}

#[cfg(not(target_os = "windows"))]
fn drive_name_for_mount(mount_point: &str, disk: &Disk) -> String {
    if mount_point == "/" {
        #[cfg(target_os = "macos")]
        return "Macintosh HD".to_string();
        #[cfg(target_os = "linux")]
        return "Root".to_string();
    }

    Path::new(mount_point)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| disk.name().to_str().map(ToOwned::to_owned))
        .unwrap_or_else(|| mount_point.to_string())
}

#[cfg(not(target_os = "windows"))]
fn is_network_file_system(file_system: &str) -> bool {
    matches!(
        file_system,
        "smbfs" | "nfs" | "webdav" | "webdavfs" | "afpfs" | "cifs" | "davfs" | "fuse.sshfs"
    )
}

// 표시 순서: 시스템 -> 외장 -> 네트워크 -> 디스크 이미지 -> 그 외, 같은 종류 안에서는 이름순.
fn sort_drives(drives: &mut [DriveInfo]) {
    drives.sort_by(|a, b| {
        drive_sort_rank(&a.device_type)
            .cmp(&drive_sort_rank(&b.device_type))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

fn drive_sort_rank(device_type: &str) -> u8 {
    match device_type {
        "system" => 0,
        "external" => 1,
        "network" => 2,
        "disk-image" => 3,
        _ => 4,
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn disk_images_and_external_disks_are_ejected() {
        for device_type in ["disk-image", "external"] {
            assert_eq!(
                eject_diskutil_args(device_type, "/Volumes/Aside Browser"),
                ["eject".to_string(), "/Volumes/Aside Browser".to_string()]
            );
        }
    }

    #[test]
    fn network_and_other_volumes_are_only_unmounted() {
        for device_type in ["network", "volume"] {
            assert_eq!(
                eject_diskutil_args(device_type, "/Volumes/Share"),
                ["unmount".to_string(), "/Volumes/Share".to_string()]
            );
        }
    }

    #[test]
    fn rejects_roots_and_unlisted_paths() {
        for path in ["/", "/Users", "/Volumes/definitely-not-mounted-xyz", ""] {
            assert!(
                eject_drive_blocking(path).is_err(),
                "should reject {path:?}"
            );
        }
    }
}
