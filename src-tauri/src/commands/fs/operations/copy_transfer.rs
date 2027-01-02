//! 복사 실행부. 복사 전 검증(동일 경로·자기 자신 안으로 복사 등)과 파일·폴더 복사를 맡는다.

use super::super::path_utils::{normalize_target_path, remove_path};
use crate::commands::fs::shared::is_operation_cancelled;
use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

/// 검증을 거친 뒤 파일은 바로, 폴더는 재귀로 복사한다. overwrite=false면 기존 대상을 절대 덮어쓰지 않는다.
pub(crate) fn copy_path_to_destination(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    copy_path(source, destination, overwrite, false, cancel_flag)
}

/// 다른 볼륨 이동용. 폴더 안의 링크를 내용으로 바꾸지 않고 링크로 다시 만든다(unix).
pub(crate) fn copy_path_preserving_links(
    source: &Path,
    destination: &Path,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    copy_path(source, destination, false, true, cancel_flag)
}

fn copy_path(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    preserve_links: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    // 폴더 링크는 내용을 따라가지 않고 링크 자체를 다시 만든다.
    if is_folder_link(source) {
        return copy_folder_link(source, destination, overwrite, cancel_flag);
    }

    let source_metadata = fs::metadata(source).map_err(|e| e.to_string())?;
    let source_link_metadata = fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    let source_canonical = source.canonicalize().map_err(|e| e.to_string())?;

    if destination.exists() {
        let destination_canonical = destination.canonicalize().map_err(|e| e.to_string())?;
        // 심볼릭 링크 등으로 표기가 달라도 같은 항목이면 막는다.
        if destination_canonical == source_canonical {
            return Err(format!(
                "Source and destination are the same: {}",
                source.display()
            ));
        }

        if !overwrite {
            return Err(format!(
                "Target path already exists: {}",
                destination.display()
            ));
        }
    }

    // 깨진 링크는 exists()가 false지만 항목은 있으므로, 덮어쓰기가 아니면 건드리지 않는다.
    if !overwrite && destination.is_symlink() {
        return Err(format!(
            "Target path already exists: {}",
            destination.display()
        ));
    }

    // unix가 아니면 폴더 링크를 만들지 않으므로 명시적으로 거부한다.
    if source_link_metadata.file_type().is_symlink() && source_metadata.is_dir() {
        return Err(format!(
            "Copying directory symlinks is not supported yet: {}",
            source.display()
        ));
    }

    if source_metadata.is_dir() {
        if overwrite {
            reject_folder_link_destination(destination)?;
        }
        let normalized_destination = normalize_target_path(destination)?;
        // 원본을 품은 상위 폴더에 덮어쓰면 읽고 있는 원본 안의 파일이 바뀔 수 있다.
        if overwrite
            && destination
                .canonicalize()
                .is_ok_and(|destination| source_canonical.starts_with(destination))
        {
            return Err(format!(
                "Cannot overwrite a folder that contains the source: {}",
                source.display()
            ));
        }

        // 폴더를 자기 하위로 복사하면 끝없이 커지므로 시작 전에 막는다.
        if normalized_destination.starts_with(&source_canonical) {
            return Err(format!(
                "Cannot copy a directory into itself: {}",
                source.display()
            ));
        }

        return copy_directory(source, destination, overwrite, preserve_links, cancel_flag);
    }

    copy_file_to_destination(source, destination, overwrite, cancel_flag)
}

fn copy_directory(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    preserve_links: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // 덮어쓰기가 아니면 create_dir로 만들어, 이미 있는 폴더에 조용히 합쳐지지 않게 한다.
    if overwrite {
        fs::create_dir_all(destination).map_err(|e| e.to_string())?;
    } else {
        fs::create_dir(destination).map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                format!("Target path already exists: {}", destination.display())
            } else {
                error.to_string()
            }
        })?;
    }

    // 생성에 성공한 뒤에만 부분 복사본을 정리한다. 이름이 충돌하면 기존 대상은 그대로 둔다.
    copy_directory_recursive(source, destination, overwrite, preserve_links, cancel_flag)
        .inspect_err(|_| {
            if !overwrite {
                let _ = remove_path(destination);
            }
        })
}

fn copy_directory_recursive(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    preserve_links: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    use walkdir::WalkDir;

    // 새로 만든 폴더의 권한은 내용을 다 쓴 뒤에 옮긴다. 읽기 전용 폴더도 채울 수 있어야 한다.
    let mut created_directories = Vec::new();
    if !overwrite {
        created_directories.push((source.to_path_buf(), destination.to_path_buf()));
    }

    for entry in WalkDir::new(source) {
        // 항목마다 취소 플래그를 확인해 큰 폴더 복사도 중간에 멈출 수 있게 한다.
        if is_operation_cancelled(cancel_flag) {
            return Err("Operation cancelled.".to_string());
        }

        let entry = entry.map_err(|e| e.to_string())?;
        let entry_path = entry.path();
        let relative_path = entry_path.strip_prefix(source).map_err(|e| e.to_string())?;

        if relative_path.as_os_str().is_empty() {
            continue;
        }

        let destination_path = destination.join(relative_path);

        if entry.file_type().is_dir() {
            if overwrite {
                reject_folder_link_destination(&destination_path)?;
            }
            if !destination_path.exists() {
                created_directories.push((entry_path.to_path_buf(), destination_path.clone()));
            }
            fs::create_dir_all(&destination_path).map_err(|e| e.to_string())?;
            continue;
        }

        // WalkDir은 링크를 따라가지 않는다. 파일 링크는 내용을, 폴더 링크는 링크 자체를 복사한다.
        if entry.file_type().is_symlink() {
            #[cfg(unix)]
            if preserve_links {
                let target = fs::read_link(entry_path).map_err(|e| e.to_string())?;
                std::os::unix::fs::symlink(target, &destination_path).map_err(|e| e.to_string())?;
                continue;
            }
            #[cfg(not(unix))]
            let _ = preserve_links;

            if is_folder_link(entry_path) {
                copy_folder_link(entry_path, &destination_path, overwrite, cancel_flag)?;
                continue;
            }

            let metadata = fs::metadata(entry_path).map_err(|e| e.to_string())?;
            if metadata.is_dir() {
                return Err(format!(
                    "Copying directory symlinks is not supported yet: {}",
                    entry_path.display()
                ));
            }
        }

        copy_file_to_destination(entry_path, &destination_path, overwrite, cancel_flag)?;
    }

    for (from, to) in created_directories.iter().rev() {
        let permissions = fs::metadata(from).map_err(|e| e.to_string())?.permissions();
        fs::set_permissions(to, permissions).map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// 폴더를 가리키는 심볼릭 링크인지 본다. 링크 생성을 지원하는 unix에서만 true다.
fn is_folder_link(path: &Path) -> bool {
    cfg!(unix) && path.is_symlink() && path.is_dir()
}

/// 원본과 같은 곳을 가리키는 링크를 만든다. 덮어쓰기여도 실제 폴더는 바꾸지 않는다.
#[cfg(unix)]
fn copy_folder_link(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    use crate::commands::fs::shared::entry_identity;
    use std::os::unix::fs::symlink;

    if is_operation_cancelled(cancel_flag) {
        return Err("Operation cancelled.".to_string());
    }
    // entry_identity는 링크를 따라가지 않으므로, 같은 곳을 가리키는 다른 링크와는 구분된다.
    if entry_identity(source).is_some_and(|id| entry_identity(destination) == Some(id)) {
        return Err(format!(
            "Source and destination are the same: {}",
            source.display()
        ));
    }

    let target = fs::read_link(source).map_err(|e| e.to_string())?;
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    // symlink는 대상이 있으면 실패하므로 덮어쓰기가 아니면 기존 항목이 보존된다.
    if !overwrite {
        return symlink(target, destination).map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                format!("Target path already exists: {}", destination.display())
            } else {
                error.to_string()
            }
        });
    }

    if fs::symlink_metadata(destination).is_ok_and(|metadata| metadata.is_dir()) {
        return Err(format!(
            "Cannot overwrite a folder with a file or a file with a folder: {}",
            destination.display()
        ));
    }

    // 임시 이름으로 만든 뒤 rename해, 실패해도 기존 대상이 남게 한다.
    let parent = destination.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            destination.display()
        )
    })?;
    let temporary = temporary_copy_path(parent)?;
    symlink(target, &temporary).map_err(|e| e.to_string())?;
    fs::rename(&temporary, destination).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })
}

#[cfg(not(unix))]
fn copy_folder_link(
    source: &Path,
    _destination: &Path,
    _overwrite: bool,
    _cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    Err(format!(
        "Copying directory symlinks is not supported yet: {}",
        source.display()
    ))
}

/// 덮어쓰기 복사가 대상의 폴더 링크를 지나 링크 너머에 쓰지 않도록 막는다. 이동과 같은 규칙이다.
fn reject_folder_link_destination(destination: &Path) -> Result<(), String> {
    if fs::symlink_metadata(destination).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err(format!(
            "Cannot overwrite a folder with a file or a file with a folder: {}",
            destination.display()
        ));
    }
    Ok(())
}

fn copy_file_to_destination(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    if is_operation_cancelled(cancel_flag) {
        return Err("Operation cancelled.".to_string());
    }

    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    if overwrite {
        return replace_file_after_check(source, destination, || Ok(()));
    }

    copy_file_without_overwrite(source, destination)
}

/// 권한·수정 시각까지 옮긴다. macOS는 `fs::copy`가 확장 속성까지 보존하고, Windows는 수정 시각을 보존한다.
fn copy_file_with_metadata(source: &Path, destination: &Path) -> Result<(), String> {
    fs::copy(source, destination).map_err(|e| e.to_string())?;

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let modified = fs::metadata(source)
            .and_then(|metadata| metadata.modified())
            .map_err(|e| e.to_string())?;
        // 읽기 전용 파일도 소유자는 수정 시각을 바꿀 수 있다.
        fs::File::open(destination)
            .and_then(|file| file.set_modified(modified))
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// 같은 폴더의 임시 파일에 다 쓴 뒤, 호출자가 요구한 검사를 통과해야 대상 파일을 교체한다.
pub(crate) fn replace_file_after_check(
    source: &Path,
    destination: &Path,
    before_replace: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let parent = destination.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            destination.display()
        )
    })?;
    let temporary = temporary_copy_path(parent)?;

    copy_file_without_overwrite(source, &temporary)?;
    let result = before_replace()
        .and_then(|()| fs::rename(&temporary, destination).map_err(|e| e.to_string()));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// 덮어쓰기 전에 새 항목을 만들어 둘, 같은 폴더의 임시 이름.
fn temporary_copy_path(parent: &Path) -> Result<PathBuf, String> {
    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    Ok(parent.join(format!(
        ".__mycommander_copy_{seed}_{}",
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    )))
}

fn copy_file_without_overwrite(source: &Path, destination: &Path) -> Result<(), String> {
    // 빈 파일을 먼저 만들면 clone할 수 없으므로 clone을 가장 먼저 시도한다.
    #[cfg(target_os = "macos")]
    if try_clone_file(source, destination)? {
        return Ok(());
    }

    // create_new로 이름을 먼저 선점해 존재 확인과 생성 사이의 경쟁 없이 기존 파일 덮어쓰기를 막는다.
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                format!("Target path already exists: {}", destination.display())
            } else {
                error.to_string()
            }
        })?;

    // 복사 도중 실패하면 방금 만든 불완전한 파일을 남기지 않는다.
    copy_file_with_metadata(source, destination).inspect_err(|_| {
        let _ = fs::remove_file(destination);
    })
}

/// APFS clone으로 복사한다. 권한·수정 시각·확장 속성이 유지되고, 대상이 있으면 덮어쓰지 않고 실패한다.
/// clone할 수 없는 경우(다른 볼륨·미지원 파일시스템 등)는 false를 돌려줘 일반 복사로 넘어가게 한다.
#[cfg(target_os = "macos")]
fn try_clone_file(source: &Path, destination: &Path) -> Result<bool, String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    // clonefile은 폴더도 통째로 복제하므로 일반 파일만 맡긴다.
    if !fs::metadata(source).is_ok_and(|metadata| metadata.is_file()) {
        return Ok(false);
    }

    let to_c_path =
        |path: &Path| CString::new(path.as_os_str().as_bytes()).map_err(|e| e.to_string());
    let source_path = to_c_path(source)?;
    let destination_path = to_c_path(destination)?;

    // SAFETY: 두 포인터는 호출이 끝날 때까지 살아 있는 NUL 종료 문자열이다.
    // flags 0은 원본 링크를 따라가 내용을 복제한다.
    let status = unsafe { libc::clonefile(source_path.as_ptr(), destination_path.as_ptr(), 0) };
    if status == 0 {
        return Ok(true);
    }

    if std::io::Error::last_os_error().kind() == ErrorKind::AlreadyExists {
        return Err(format!(
            "Target path already exists: {}",
            destination.display()
        ));
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn directory_copy_preserves_destination_created_after_validation() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("mycommander_copy_collision_{suffix}"));
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("source.txt"), b"source").unwrap();
        fs::create_dir(&destination).unwrap();
        let existing = destination.join("existing.txt");
        fs::write(&existing, b"existing").unwrap();

        // 사전 검사는 통과했지만 실제 생성 시점에는 대상이 이미 있는 상황을 재현한다.
        let result = copy_directory(&source, &destination, false, false, None);
        let existing_contents = fs::read(existing);
        let source_contents = fs::read(source.join("source.txt"));
        let copied = destination.join("source.txt").exists();
        fs::remove_dir_all(root).unwrap();

        assert_eq!(
            result,
            Err(format!(
                "Target path already exists: {}",
                destination.display()
            ))
        );
        assert_eq!(existing_contents.unwrap(), b"existing");
        assert_eq!(source_contents.unwrap(), b"source");
        assert!(!copied);
    }

    /// 파일 첫 블록의 디스크 위치. clone한 파일은 원본과 같은 블록을 가리킨다.
    #[cfg(target_os = "macos")]
    fn physical_offset(path: &Path) -> i64 {
        use std::os::fd::AsRawFd;

        let file = fs::File::open(path).unwrap();
        file.sync_all().unwrap();
        let mut info = libc::log2phys {
            l2p_flags: 0,
            l2p_contigbytes: 0,
            l2p_devoffset: 0,
        };
        // SAFETY: 열린 파일 디스크립터와 F_LOG2PHYS가 요구하는 구조체를 넘긴다.
        let status = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_LOG2PHYS, &mut info) };
        assert_eq!(status, 0, "{}", std::io::Error::last_os_error());
        info.l2p_devoffset
    }

    /// 임시 폴더가 APFS라는 전제의 테스트다(macOS 기본 설정).
    #[cfg(target_os = "macos")]
    #[test]
    fn file_copy_clones_blocks_on_apfs_for_new_and_replaced_targets() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("mycommander_copy_clone_{suffix}"));
        fs::create_dir(&root).unwrap();
        let source = root.join("source");
        let created = root.join("created");
        let replaced = root.join("replaced");
        fs::write(&source, vec![7u8; 1 << 20]).unwrap();
        fs::write(&replaced, b"old").unwrap();

        copy_path_to_destination(&source, &created, false, None).unwrap();
        copy_path_to_destination(&source, &replaced, true, None).unwrap();
        let source_offset = physical_offset(&source);
        let created_offset = physical_offset(&created);
        let replaced_offset = physical_offset(&replaced);
        fs::remove_dir_all(root).unwrap();

        assert_eq!(created_offset, source_offset);
        assert_eq!(replaced_offset, source_offset);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn file_link_copy_keeps_contents_permissions_times_and_xattrs() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        use std::process::Command;

        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("mycommander_copy_meta_{suffix}"));
        fs::create_dir(&root).unwrap();
        let source = root.join("source");
        let link = root.join("link");
        let destination = root.join("destination");
        fs::write(&source, b"source").unwrap();
        fs::set_permissions(&source, fs::Permissions::from_mode(0o750)).unwrap();
        let modified = UNIX_EPOCH + std::time::Duration::from_secs(1_000_000);
        fs::File::options()
            .write(true)
            .open(&source)
            .unwrap()
            .set_modified(modified)
            .unwrap();
        let written = Command::new("xattr")
            .args(["-w", "com.mycommander.test", "kept"])
            .arg(&source)
            .status()
            .unwrap();
        assert!(written.success());
        symlink(&source, &link).unwrap();

        copy_path_to_destination(&link, &destination, false, None).unwrap();
        let metadata = fs::symlink_metadata(&destination).unwrap();
        let contents = fs::read(&destination).unwrap();
        let attribute = Command::new("xattr")
            .args(["-p", "com.mycommander.test"])
            .arg(&destination)
            .output()
            .unwrap();
        fs::remove_dir_all(root).unwrap();

        assert!(metadata.is_file());
        assert_eq!(contents, b"source");
        assert_eq!(metadata.permissions().mode() & 0o777, 0o750);
        assert_eq!(metadata.modified().unwrap(), modified);
        assert_eq!(attribute.stdout, b"kept\n");
    }

    #[test]
    fn file_replacement_cleans_staged_copy_when_final_check_rejects_it() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("mycommander_copy_recheck_{suffix}"));
        fs::create_dir(&root).unwrap();
        let source = root.join("source");
        let destination = root.join("destination");
        fs::write(&source, b"source").unwrap();
        fs::write(&destination, b"original").unwrap();

        let result = replace_file_after_check(&source, &destination, || {
            assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
            fs::write(&destination, b"edited while staging").unwrap();
            Err("destination changed".to_string())
        });

        assert_eq!(result, Err("destination changed".to_string()));
        assert_eq!(fs::read(destination).unwrap(), b"edited while staging");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        fs::remove_dir_all(root).unwrap();
    }
}
