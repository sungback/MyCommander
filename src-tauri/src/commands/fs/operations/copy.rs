//! 복사 Tauri 명령과 진행률 래퍼. 이름 충돌·진행률·실제 전송은 하위 모듈이 나눠 맡는다.

use crate::commands::fs::shared::{
    entry_identity, is_operation_cancelled, validate_fs_path, validate_fs_paths, ProgressPayload,
};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::Emitter;

#[path = "copy_conflicts.rs"]
mod copy_conflicts;
#[path = "copy_naming.rs"]
mod copy_naming;
#[path = "copy_progress.rs"]
mod copy_progress;
#[path = "copy_transfer.rs"]
mod copy_transfer;

pub(crate) use copy_conflicts::collect_copy_conflicts;
use copy_naming::make_copy_name;
use copy_progress::{emit_copy_progress, file_name_for_progress};
pub(crate) use copy_transfer::{
    copy_path_preserving_links, copy_path_to_destination, replace_file_after_check,
};

/// 프런트엔드가 직접 부르는 복사 명령. 경로를 검증하고, 취소 없이 실행하며 "fs-progress" 이벤트로 진행률을 보낸다.
#[tauri::command(rename_all = "snake_case")]
pub async fn copy_files(
    app: tauri::AppHandle,
    source_paths: Vec<String>,
    target_path: String,
    keep_both: Option<bool>,
    overwrite: Option<bool>,
) -> Result<Vec<String>, String> {
    validate_fs_paths(&source_paths)?;
    validate_fs_path(&target_path)?;
    copy_files_with_cancel_and_progress(
        source_paths,
        target_path,
        keep_both,
        overwrite,
        None,
        move |payload| {
            let _ = app.emit("fs-progress", payload);
        },
    )
    .await
}

/// 직접 호출과 작업 큐가 공유하는 본체. 진행률 전달 방식은 호출자가 emit_progress로 주입한다.
pub async fn copy_files_with_cancel_and_progress<F>(
    source_paths: Vec<String>,
    target_path: String,
    keep_both: Option<bool>,
    overwrite: Option<bool>,
    cancel_flag: Option<Arc<AtomicBool>>,
    emit_progress: F,
) -> Result<Vec<String>, String>
where
    F: Fn(ProgressPayload) + Send + 'static,
{
    let keep_both = keep_both.unwrap_or(false);
    let overwrite = overwrite.unwrap_or(false);
    let total = source_paths.len() as u64;
    // 파일 I/O는 블로킹이므로 async 런타임 스레드를 막지 않게 별도 스레드에서 실행한다.
    tokio::task::spawn_blocking(move || {
        if source_paths.is_empty() {
            return Ok(vec![]);
        }

        if is_operation_cancelled(cancel_flag.as_deref()) {
            return Err("Operation cancelled.".to_string());
        }

        if source_paths.len() == 1 {
            let file_name = file_name_for_progress(&source_paths[0]);
            let saved = copy_single_path(
                Path::new(&source_paths[0]),
                &target_path,
                keep_both,
                overwrite,
                cancel_flag.as_deref(),
            )?;
            emit_copy_progress(&emit_progress, 1, total, file_name);
            return Ok(vec![saved]);
        }

        // 여러 항목은 항상 폴더 안으로 복사하므로 대상이 폴더여야 한다.
        let target_root = Path::new(&target_path);
        fs::create_dir_all(target_root).map_err(|e| e.to_string())?;
        if !target_root.is_dir() {
            return Err(format!("{target_path} is not a directory"));
        }

        let mut saved_names = Vec::with_capacity(source_paths.len());
        let mut placed = HashSet::new();
        for (index, source) in source_paths.iter().enumerate() {
            if is_operation_cancelled(cancel_flag.as_deref()) {
                return Err("Operation cancelled.".to_string());
            }
            let file_name = file_name_for_progress(source);
            // 덮어쓰기에서 같은 이름의 원본이 여럿이면 앞에 복사한 항목이 사라지므로 멈춘다.
            let destination = Path::new(source)
                .file_name()
                .map(|name| target_root.join(name));
            if overwrite
                && destination
                    .as_deref()
                    .and_then(entry_identity)
                    .is_some_and(|id| placed.contains(&id))
            {
                return Err(format!(
                    "Multiple items have the same name, so overwriting would keep only one: {file_name}"
                ));
            }
            let saved = copy_path_into_dir(
                Path::new(source),
                target_root,
                keep_both,
                overwrite,
                cancel_flag.as_deref(),
            )?;
            if let Some(id) = entry_identity(&target_root.join(&saved)) {
                placed.insert(id);
            }
            saved_names.push(saved);
            emit_copy_progress(&emit_progress, (index + 1) as u64, total, file_name);
        }
        Ok(saved_names)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 항목이 하나일 때만 target_path를 "새 이름"으로도 해석한다. 폴더이거나 구분자로 끝나면 그 안에 복사한다.
fn copy_single_path(
    source: &Path,
    target_path: &str,
    keep_both: bool,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<String, String> {
    let target = Path::new(target_path);

    if target.exists() && target.is_dir() {
        return copy_path_into_dir(source, target, keep_both, overwrite, cancel_flag);
    }

    if target_path.ends_with(std::path::MAIN_SEPARATOR)
        || target_path.ends_with('/')
        || target_path.ends_with('\\')
    {
        fs::create_dir_all(target).map_err(|e| e.to_string())?;
        return copy_path_into_dir(source, target, keep_both, overwrite, cancel_flag);
    }

    copy_path_to_destination(source, target, overwrite, cancel_flag)?;
    Ok(target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default())
}

fn copy_path_into_dir(
    source: &Path,
    target_dir: &Path,
    keep_both: bool,
    overwrite: bool,
    cancel_flag: Option<&AtomicBool>,
) -> Result<String, String> {
    let file_name = source
        .file_name()
        .ok_or_else(|| format!("Could not determine file name for {}", source.display()))?;

    // 같은 폴더로의 복사는 원본을 덮어쓰게 되므로 keep_both와 무관하게 새 이름을 만든다.
    let same_folder = source.parent().map(|p| p == target_dir).unwrap_or(false);

    let destination = if same_folder
        || (keep_both
            && (target_dir.join(file_name).exists() || target_dir.join(file_name).is_symlink()))
    {
        make_copy_name(source, target_dir)
    } else {
        target_dir.join(file_name)
    };

    let saved_name = destination
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    copy_path_to_destination(source, &destination, overwrite, cancel_flag)?;
    Ok(saved_name)
}

/// 복사 전에 대상 폴더에서 이름이 충돌하는 항목을 조회한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn check_copy_conflicts(
    source_paths: Vec<String>,
    target_path: String,
) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || collect_copy_conflicts(&source_paths, &target_path))
        .await
        .map_err(|e| e.to_string())?
}
