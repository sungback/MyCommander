pub(crate) mod attributes;
pub(crate) mod copy;
pub(crate) mod copy_space;
pub(crate) mod delete;
pub(crate) mod move_ops;
mod path_utils;
pub(crate) mod rename;

use crate::commands::fs::shared::validate_fs_path;
use std::fs;

pub(crate) use copy::copy_files_with_cancel_and_progress;
#[cfg(test)]
pub(crate) use copy::{collect_copy_conflicts, copy_path_to_destination};
#[cfg(test)]
pub(crate) use delete::{collapse_nested_paths, collect_delete_progress_targets};
pub(crate) use delete::{delete_files_with_cancel_and_progress, require_confirmed_path_count};
pub(crate) use move_ops::move_files_with_cancel_and_progress;
#[cfg(test)]
pub(crate) use move_ops::move_path_to_destination_with_rename;
#[cfg(test)]
pub(crate) use rename::{apply_batch_rename_operations, BatchRenameOperation};
#[cfg(test)]
pub(crate) use rename::{create_file, rename_file};

#[tauri::command(rename_all = "snake_case")]
pub async fn create_directory(path: String) -> Result<(), String> {
    validate_fs_path(&path)?;
    // 상위 폴더는 만들되, 마지막 이름이 이미 있으면 성공으로 넘기지 않는다.
    if let Some(parent) = std::path::Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::create_dir(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            format!("Target path already exists: {path}")
        } else {
            e.to_string()
        }
    })
}

#[cfg(test)]
#[path = "operations_tests.rs"]
mod operations_tests;
