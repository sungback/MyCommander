//! 이동 명령. 같은 볼륨은 rename, 다른 볼륨은 복사 후 원본 삭제로 처리하고 덮어쓰기는 백업으로 보호한다.

use super::copy::copy_path_preserving_links;
use super::path_utils::{normalize_target_path, remove_path};
use crate::commands::fs::shared::{
    entry_identity, is_operation_cancelled, validate_fs_path, validate_fs_paths, ProgressPayload,
};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::Emitter;

#[tauri::command(rename_all = "snake_case")]
pub async fn move_files(
    app: tauri::AppHandle,
    source_paths: Vec<String>,
    target_dir: String,
    overwrite: Option<bool>,
) -> Result<(), String> {
    validate_fs_paths(&source_paths)?;
    validate_fs_path(&target_dir)?;
    move_files_with_cancel(app, source_paths, target_dir, overwrite, None).await
}

pub async fn move_files_with_cancel(
    app: tauri::AppHandle,
    source_paths: Vec<String>,
    target_dir: String,
    overwrite: Option<bool>,
    cancel_flag: Option<Arc<AtomicBool>>,
) -> Result<(), String> {
    move_files_with_cancel_and_progress(
        source_paths,
        target_dir,
        overwrite,
        cancel_flag,
        move |payload| {
            let _ = app.emit("fs-progress", payload);
        },
    )
    .await
}

/// 직접 호출과 작업 큐가 공유하는 본체. 항목을 하나씩 검증·이동하고 항목마다 진행률을 보낸다.
pub async fn move_files_with_cancel_and_progress<F>(
    source_paths: Vec<String>,
    target_dir: String,
    overwrite: Option<bool>,
    cancel_flag: Option<Arc<AtomicBool>>,
    emit_progress: F,
) -> Result<(), String>
where
    F: Fn(ProgressPayload) + Send + 'static,
{
    let overwrite = overwrite.unwrap_or(false);
    let total = source_paths.len() as u64;
    let multiple_sources = source_paths.len() > 1;

    let mut placed = HashSet::new();

    for (index, path) in source_paths.iter().enumerate() {
        if is_operation_cancelled(cancel_flag.as_deref()) {
            return Err("Operation cancelled.".to_string());
        }
        let src = Path::new(path);
        let file_name = src
            .file_name()
            .ok_or_else(|| format!("Could not determine file name for {}", src.display()))?;
        let file_name_str = file_name.to_string_lossy().to_string();
        let dest = resolve_move_destination(src, &target_dir, multiple_sources)?;

        ensure_move_destination_valid(src, &dest, &file_name_str, overwrite)?;

        // 덮어쓰기에서 같은 이름의 원본이 여럿이면 앞에 옮긴 항목이 사라지므로 멈춘다.
        if overwrite && entry_identity(&dest).is_some_and(|id| placed.contains(&id)) {
            return Err(format!(
                "Multiple items have the same name, so overwriting would keep only one: {file_name_str}"
            ));
        }

        move_path_to_destination(src, &dest, overwrite, cancel_flag.as_deref())?;
        if let Some(id) = entry_identity(&dest) {
            placed.insert(id);
        }
        emit_progress(ProgressPayload {
            operation: "move".to_string(),
            current: (index + 1) as u64,
            total,
            current_file: file_name_str,
            unit: "items".to_string(),
        });
    }
    Ok(())
}

fn move_path_to_destination(
    source: &Path,
    destination: &Path,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    // 덮어쓰기는 기존 대상을 바로 지우지 않고 임시 이름으로 옮겨 둔 뒤, 이동에 성공했을 때만 삭제한다.
    if overwrite && destination.exists() {
        // 원본을 품은 상위 폴더와 합치면 원본 안의 파일끼리 덮어쓸 수 있다.
        if let (Ok(source_path), Ok(destination_path)) =
            (source.canonicalize(), destination.canonicalize())
        {
            if source_path.starts_with(&destination_path) {
                return Err(format!(
                    "Cannot overwrite a folder that contains the source: {}",
                    source.display()
                ));
            }
        }
        if is_real_directory(source) && is_real_directory(destination) {
            return merge_directory_into(source, destination, cancel_flag);
        }
        if is_real_directory(source) != is_real_directory(destination) {
            return Err(format!(
                "Cannot overwrite a folder with a file or a file with a folder: {}",
                destination.display()
            ));
        }
        return move_with_backup(destination, cancel_flag, || {
            move_path_to_destination_with_rename(
                source,
                destination,
                |source, destination| fs::rename(source, destination),
                cancel_flag,
            )
        });
    }

    move_path_to_destination_with_rename(
        source,
        destination,
        |source, destination| fs::rename(source, destination),
        cancel_flag,
    )
}

fn is_real_directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir())
}

/// 폴더 덮어쓰기 이동은 합친다. 대상 폴더를 통째로 바꾸면 대상에만 있던 파일이 영구 삭제되기 때문이다.
fn merge_directory_into(
    source: &Path,
    destination: &Path,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String> {
    let entries = fs::read_dir(source)
        .and_then(|entries| entries.collect::<Result<Vec<_>, _>>())
        .map_err(|e| e.to_string())?;

    for entry in entries {
        if is_operation_cancelled(cancel_flag) {
            return Err("Operation cancelled.".to_string());
        }
        let target = destination.join(entry.file_name());
        // 깨진 링크도 존재하는 항목으로 보고 같은 규칙을 적용한다.
        if fs::symlink_metadata(&target).is_ok() {
            move_path_to_destination(&entry.path(), &target, true, cancel_flag)?;
        } else {
            move_path_to_destination(&entry.path(), &target, false, cancel_flag)?;
        }
    }

    fs::remove_dir(source).map_err(|e| e.to_string())
}

pub(super) fn move_with_backup(
    destination: &Path,
    cancel_flag: Option<&AtomicBool>,
    move_item: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if is_operation_cancelled(cancel_flag) {
        return Err("Operation cancelled.".to_string());
    }

    let backup_destination = get_temporary_move_path(destination)?;
    fs::rename(destination, &backup_destination).map_err(|e| e.to_string())?;

    match move_item() {
        Ok(()) => {
            remove_path(&backup_destination)?;
            Ok(())
        }
        Err(move_error) => match fs::symlink_metadata(destination) {
            Err(error) if error.kind() == ErrorKind::NotFound => {
                fs::rename(&backup_destination, destination).map_err(|restore_error| {
                    format!(
                        "{move_error}\nCould not restore the previous destination ({restore_error}). Its backup is at {}.",
                        backup_destination.display()
                    )
                })?;
                Err(move_error)
            }
            // 원본 삭제가 실패하면 새 복사본이 이미 대상에 있을 수 있다. 어느 쪽도 지우지 않는다.
            _ => Err(format!(
                "{move_error}\nPrevious destination backup is at {}.",
                backup_destination.display()
            )),
        },
    }
}

/// rename 동작을 인자로 받아, 테스트에서 CrossesDevices 오류 분기를 재현할 수 있게 한다.
pub(crate) fn move_path_to_destination_with_rename<F>(
    source: &Path,
    destination: &Path,
    rename: F,
    cancel_flag: Option<&AtomicBool>,
) -> Result<(), String>
where
    F: Fn(&Path, &Path) -> std::io::Result<()>,
{
    match rename(source, destination) {
        Ok(()) => Ok(()),
        // 다른 볼륨 사이에서는 rename이 불가능하므로 복사 후 삭제로 대체한다.
        Err(error) if error.kind() == ErrorKind::CrossesDevices => {
            move_path_across_filesystems(source, destination, cancel_flag, remove_path)
        }
        Err(error) => Err(error.to_string()),
    }
}

pub(super) fn move_path_across_filesystems(
    source: &Path,
    destination: &Path,
    cancel_flag: Option<&AtomicBool>,
    remove_source: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let source_link_metadata = fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    // 복사로 대체하면 링크가 가리키는 내용으로 바뀌므로 다른 볼륨으로의 링크 이동은 거부한다.
    if source_link_metadata.file_type().is_symlink() {
        return Err(format!(
            "Cross-volume move of symbolic links is not supported: {}",
            source.display()
        ));
    }

    // 임시 이름으로 먼저 복사하고 끝난 뒤에만 최종 이름으로 rename한다. 도중에 실패·취소돼도 대상 위치에 불완전한 항목이 남지 않는다.
    let temporary_destination = get_temporary_move_path(destination)?;
    copy_path_preserving_links(source, &temporary_destination, cancel_flag)?;

    // 복사하는 동안 같은 이름이 생겼다면 덮어쓰지 않고 중단한다.
    if destination.exists() {
        let _ = remove_path(&temporary_destination);
        return Err(format!(
            "Target path already exists: {}",
            destination.display()
        ));
    }

    if let Err(error) = fs::rename(&temporary_destination, destination) {
        let _ = remove_path(&temporary_destination);
        return Err(error.to_string());
    }

    remove_source(source).map_err(|error| {
        format!(
            "Copied to {} but could not remove the source at {} ({error}).",
            destination.display(),
            source.display()
        )
    })
}

/// 대상이 기존 폴더면 그 안으로, 아니면 항목 하나에 한해 대상 경로 자체를 새 이름으로 해석한다.
fn resolve_move_destination(
    source: &Path,
    target_path: &str,
    multiple_sources: bool,
) -> Result<PathBuf, String> {
    let target = Path::new(target_path);

    if target.exists() && target.is_dir() {
        let file_name = source
            .file_name()
            .ok_or_else(|| format!("Could not determine file name for {}", source.display()))?;
        return Ok(target.join(file_name));
    }

    if multiple_sources {
        return Err(format!(
            "Move target must be an existing folder when moving multiple items: {}",
            target.display()
        ));
    }

    let parent = target.parent().ok_or_else(|| {
        format!(
            "Could not determine target parent directory for {}",
            target.display()
        )
    })?;
    if !parent.exists() {
        return Err(format!(
            "Target parent directory does not exist: {}",
            parent.display()
        ));
    }

    Ok(target.to_path_buf())
}

fn ensure_move_destination_valid(
    source: &Path,
    destination: &Path,
    file_name_str: &str,
    overwrite: bool,
) -> Result<(), String> {
    if source == destination {
        return Err(format!("이미 같은 위치에 있습니다: {file_name_str}"));
    }

    let source_canonical = source.canonicalize().map_err(|e| e.to_string())?;
    if destination.exists() {
        let destination_canonical = destination.canonicalize().map_err(|e| e.to_string())?;
        if source_canonical == destination_canonical {
            return Err(format!("이미 같은 위치에 있습니다: {file_name_str}"));
        }

        if !overwrite {
            return Err(format!(
                "Target path already exists: {}",
                destination.display()
            ));
        }
    }

    // 깨진 링크는 exists()가 false지만, rename이 말없이 바꿔 버리므로 따로 막는다.
    if !overwrite && destination.is_symlink() {
        return Err(format!(
            "Target path already exists: {}",
            destination.display()
        ));
    }

    if source.is_dir() {
        let normalized_destination = normalize_target_path(destination)?;
        if normalized_destination.starts_with(&source_canonical) {
            return Err(format!(
                "Cannot move a directory into itself: {}",
                source.display()
            ));
        }
    }

    Ok(())
}

/// 같은 부모 폴더에 숨김 임시 이름을 만든다. 같은 볼륨이라 최종 rename이 원자적으로 이뤄진다.
fn get_temporary_move_path(destination: &Path) -> Result<PathBuf, String> {
    let parent = destination.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            destination.display()
        )
    })?;
    let file_name = destination
        .file_name()
        .ok_or_else(|| {
            format!(
                "Could not determine file name for {}",
                destination.display()
            )
        })?
        .to_string_lossy();
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();

    for attempt in 0..1000usize {
        let candidate = parent.join(format!(".__mycommander_move_{seed}_{attempt}_{file_name}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(format!(
        "Could not create a temporary move path for {}",
        destination.display()
    ))
}
