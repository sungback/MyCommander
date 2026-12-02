//! 복사 실행부. 복사 전 검증(동일 경로·자기 자신 안으로 복사 등)과 파일·폴더 복사를 맡는다.

use super::super::path_utils::{normalize_target_path, remove_path};
use crate::commands::fs::shared::is_operation_cancelled;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::atomic::AtomicBool;

/// 검증을 거친 뒤 파일은 바로, 폴더는 재귀로 복사한다. overwrite=false면 기존 대상을 절대 덮어쓰지 않는다.
pub(crate) fn copy_path_to_destination(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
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

    // 폴더를 가리키는 링크는 아직 지원하지 않으므로 명시적으로 거부한다.
    if source_link_metadata.file_type().is_symlink() && source_metadata.is_dir() {
        return Err(format!(
            "Copying directory symlinks is not supported yet: {}",
            source.display()
        ));
    }

    if source_metadata.is_dir() {
        let normalized_destination = normalize_target_path(destination)?;
        // 폴더를 자기 하위로 복사하면 끝없이 커지므로 시작 전에 막는다.
        if normalized_destination.starts_with(&source_canonical) {
            return Err(format!(
                "Cannot copy a directory into itself: {}",
                source.display()
            ));
        }

        if let Err(error) = copy_directory_recursive(source, destination, overwrite, cancel_flag) {
            // 실패한 부분 복사본은 새로 만든 경우에만 지운다. 덮어쓰기 모드에서는 기존 데이터가 섞여 있어 지우면 원본 대상을 잃는다.
            if !overwrite {
                let _ = remove_path(destination);
            }
            return Err(error);
        }
        return Ok(());
    }

    copy_file_to_destination(source, destination, overwrite, cancel_flag)
}

fn copy_directory_recursive(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    use walkdir::WalkDir;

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
            fs::create_dir_all(&destination_path).map_err(|e| e.to_string())?;
            continue;
        }

        // WalkDir은 링크를 따라가지 않는다. 폴더를 가리키는 링크는 파일처럼 복사할 수 없어 중단한다.
        if entry.file_type().is_symlink() {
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
        fs::copy(source, destination).map_err(|e| e.to_string())?;
        return Ok(());
    }

    copy_file_without_overwrite(source, destination)?;
    Ok(())
}

fn copy_file_without_overwrite(source: &Path, destination: &Path) -> Result<(), String> {
    let mut source_file = fs::File::open(source).map_err(|e| e.to_string())?;
    // create_new로 열어 존재 확인과 생성 사이의 경쟁 없이 기존 파일 덮어쓰기를 막는다.
    let mut destination_file = OpenOptions::new()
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
    if let Err(error) = io::copy(&mut source_file, &mut destination_file) {
        let _ = fs::remove_file(destination);
        return Err(error.to_string());
    }

    Ok(())
}
