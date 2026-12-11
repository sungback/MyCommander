//! 새 파일 만들기와 이름 바꾸기. 기존 항목을 덮어쓰지 않으며, 일괄 이름 바꾸기는 실패 시 되돌린다.

use crate::commands::fs::shared::{entry_identity, validate_fs_path, validate_fs_paths};
use serde::Deserialize;
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
/// 일괄 이름 바꾸기 한 건. 경로는 절대 경로여야 한다.
pub(crate) struct BatchRenameOperation {
    pub(crate) old_path: String,
    pub(crate) new_path: String,
}

#[derive(Clone)]
struct PreparedBatchRenameOperation {
    old_path: PathBuf,
    new_path: PathBuf,
    // 이름을 서로 맞바꾸는 경우(a↔b)에도 충돌하지 않도록 거치는 중간 이름.
    temp_path: PathBuf,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_file(path: String) -> Result<(), String> {
    validate_fs_path(&path)?;
    create_new_file(Path::new(&path))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn rename_file(old_path: String, new_path: String) -> Result<(), String> {
    validate_fs_path(&old_path)?;
    validate_fs_path(&new_path)?;
    let old_path = PathBuf::from(old_path);
    let new_path = PathBuf::from(new_path);

    tokio::task::spawn_blocking(move || rename_file_without_overwrite(&old_path, &new_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn apply_batch_rename(operations: Vec<BatchRenameOperation>) -> Result<(), String> {
    let all_paths: Vec<String> = operations
        .iter()
        .flat_map(|op| [op.old_path.clone(), op.new_path.clone()])
        .collect();
    validate_fs_paths(&all_paths)?;
    tokio::task::spawn_blocking(move || apply_batch_rename_operations(operations))
        .await
        .map_err(|e| e.to_string())?
}

/// create_new로 열어 이미 있는 파일을 덮어쓰거나 잘라내지 않는다.
fn create_new_file(path: &Path) -> Result<(), String> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                format!("Target path already exists: {}", path.display())
            } else {
                error.to_string()
            }
        })
}

/// fs::rename은 대상이 있으면 덮어쓰므로 먼저 존재를 확인한다. symlink_metadata를 써서 깨진 링크도 존재로 본다.
fn rename_file_without_overwrite(old_path: &Path, new_path: &Path) -> Result<(), String> {
    fs::symlink_metadata(old_path).map_err(|error| {
        if error.kind() == ErrorKind::NotFound {
            format!("Source path does not exist: {}", old_path.display())
        } else {
            error.to_string()
        }
    })?;

    // 대소문자만 바꾸는 이름은 대소문자를 구분하지 않는 파일시스템에서 대상이 이미 있는 것처럼 보이므로, 같은 항목이면 허용한다.
    let target_is_same_entry = match fs::symlink_metadata(new_path) {
        Ok(_) => {
            if !paths_refer_to_same_entry(old_path, new_path) {
                return Err(format!(
                    "Target path already exists: {}",
                    new_path.display()
                ));
            }
            true
        }
        Err(error) if error.kind() == ErrorKind::NotFound => false,
        Err(error) => return Err(error.to_string()),
    };

    if old_path == new_path {
        return Ok(());
    }

    if target_is_same_entry {
        return rename_same_entry_through_temporary_path(old_path, new_path);
    }

    fs::rename(old_path, new_path).map_err(|e| e.to_string())
}

/// 임시 이름을 거쳐 두 단계로 바꾸고, 두 번째 단계가 실패하면 원래 이름으로 되돌린다.
fn rename_same_entry_through_temporary_path(
    old_path: &Path,
    new_path: &Path,
) -> Result<(), String> {
    let temp_path = get_temporary_rename_path(old_path, 0)?;

    fs::rename(old_path, &temp_path).map_err(|e| e.to_string())?;
    // 원본을 옮긴 뒤에도 대상이 남아 있으면 다른 항목(하드링크 등)이므로 덮어쓰지 않는다.
    let renamed = if fs::symlink_metadata(new_path).is_ok() {
        Err(format!(
            "Target path already exists: {}",
            new_path.display()
        ))
    } else {
        fs::rename(&temp_path, new_path).map_err(|e| e.to_string())
    };
    renamed.map_err(|error| {
        let rollback_result = fs::rename(&temp_path, old_path);
        match rollback_result {
            Ok(()) => error,
            Err(rollback_error) => {
                format!("{} (rollback failed: {})", error, rollback_error)
            }
        }
    })
}

// 링크를 따라가지 않고 비교한다. 따라가면 링크와 그 대상이 같은 항목으로 보여 대상을 덮어쓴다.
fn paths_refer_to_same_entry(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    // Windows의 링크 식별자는 경로 자체라서, 대소문자만 바꾸는 이름은 따로 인정한다.
    #[cfg(windows)]
    if left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase() {
        return true;
    }
    matches!(
        (entry_identity(left), entry_identity(right)),
        (Some(left), Some(right)) if left == right
    )
}

/// 검증 후 전부 임시 이름으로 옮기고 최종 이름으로 옮기는 두 단계로 처리한다. 어느 단계에서 실패해도 이미 옮긴 항목을 롤백한다.
pub(crate) fn apply_batch_rename_operations(
    operations: Vec<BatchRenameOperation>,
) -> Result<(), String> {
    let filtered_operations: Vec<BatchRenameOperation> = operations
        .into_iter()
        .filter(|operation| operation.old_path != operation.new_path)
        .collect();

    if filtered_operations.is_empty() {
        return Ok(());
    }

    let old_paths: HashSet<PathBuf> = filtered_operations
        .iter()
        .map(|operation| PathBuf::from(&operation.old_path))
        .collect();
    let mut new_paths = HashSet::new();

    for operation in &filtered_operations {
        let old_path = Path::new(&operation.old_path);
        let new_path = Path::new(&operation.new_path);

        if !old_path.exists() {
            return Err(format!(
                "Source path does not exist: {}",
                old_path.display()
            ));
        }

        if !new_paths.insert(new_path.to_path_buf()) {
            return Err(format!(
                "Multiple items cannot be renamed to the same path: {}",
                new_path.display()
            ));
        }

        // 대상이 이미 있어도 같은 일괄 작업에서 옮겨질 항목이면 허용한다.
        // 대소문자만 바꾸는 경우처럼 자기 자신을 가리키면 허용한다.
        if new_path.exists()
            && !old_paths.contains(new_path)
            && entry_identity(new_path) != entry_identity(old_path)
        {
            return Err(format!(
                "Target path already exists: {}",
                new_path.display()
            ));
        }
    }

    let prepared_operations = filtered_operations
        .iter()
        .enumerate()
        .map(|(index, operation)| {
            let old_path = PathBuf::from(&operation.old_path);
            let new_path = PathBuf::from(&operation.new_path);
            let temp_path = get_temporary_rename_path(&old_path, index)?;

            Ok(PreparedBatchRenameOperation {
                old_path,
                new_path,
                temp_path,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;

    for (i, operation) in prepared_operations.iter().enumerate() {
        if let Err(error) = fs::rename(&operation.old_path, &operation.temp_path) {
            rollback_temp_renames(&prepared_operations[..i]);
            return Err(error.to_string());
        }
    }

    for (i, operation) in prepared_operations.iter().enumerate() {
        // 원본은 모두 임시 이름으로 옮겼으므로 여기 남아 있으면 충돌이다. 대소문자만 다른 두 대상도 잡힌다.
        let renamed = if fs::symlink_metadata(&operation.new_path).is_ok() {
            Err(format!(
                "Target path already exists: {}",
                operation.new_path.display()
            ))
        } else {
            fs::rename(&operation.temp_path, &operation.new_path).map_err(|e| e.to_string())
        };
        if let Err(error) = renamed {
            // 이름을 맞바꾼 항목이 서로 덮어쓰지 않게, 전부 임시 이름으로 되돌린 뒤 원래 이름을 복원한다.
            rollback_target_renames(&prepared_operations[..i]);
            rollback_temp_renames(&prepared_operations);
            return Err(error);
        }
    }

    Ok(())
}

fn get_temporary_rename_path(path: &Path, index: usize) -> Result<PathBuf, String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Could not find parent directory for {}", path.display()))?;
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();

    for attempt in 0..1000usize {
        let candidate = parent.join(format!(
            ".__mycommander_batch_rename_{seed}_{index}_{attempt}"
        ));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(format!(
        "Could not create a temporary rename path for {}",
        path.display()
    ))
}

// 임시 이름으로 옮긴 항목을 원래 이름으로 되돌린다.
fn rollback_temp_renames(operations: &[PreparedBatchRenameOperation]) {
    for operation in operations.iter().rev() {
        let _ = fs::rename(&operation.temp_path, &operation.old_path);
    }
}

// 2단계 실패 시: 이미 최종 이름이 된 항목을 임시 이름으로 되돌린다.
fn rollback_target_renames(operations: &[PreparedBatchRenameOperation]) {
    for operation in operations.iter().rev() {
        let _ = fs::rename(&operation.new_path, &operation.temp_path);
    }
}
