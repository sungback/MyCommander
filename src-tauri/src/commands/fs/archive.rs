// ZIP 압축·해제·미리보기 Tauri 명령 진입점. 실제 처리는 하위 모듈(create/extract/preview/paths)이 맡는다.
mod create;
mod distribution;
mod extract;
mod extract_selected;
mod paths;
mod portable_names;
mod preview;
mod process;
mod progress;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use create::{create_zip_archive, create_zip_archive_from_paths};
pub(crate) use extract::extract_zip_archive;
pub(crate) use extract_selected::extract_selected_zip_entries;
pub use extract_selected::ZipEntrySelection;
pub(crate) use preview::preview_zip_archive_sync;
pub use preview::ZipArchivePreview;
#[allow(unused_imports)]
pub use preview::ZipEntryPreview;

#[cfg(test)]
pub(crate) use extract::{extract_zip_entries_native, flatten_matching_archive_root_dir};
#[cfg(test)]
pub(crate) use paths::{
    decode_zip_entry_name, get_hidden_temp_archive_path, get_unique_archive_path,
    get_unique_archive_path_named, get_unique_extraction_dir, safe_enclosed_path,
    validate_zip_source_directory,
};

// 진행 중인 압축 작업의 취소 플래그. 한 번에 하나의 압축만 허용하며, 없으면 None이다.
static ZIP_OPERATION_STATE: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();

fn zip_operation_state() -> &'static Mutex<Option<Arc<AtomicBool>>> {
    ZIP_OPERATION_STATE.get_or_init(|| Mutex::new(None))
}

// 압축 작업 시작을 등록한다. 이미 진행 중이면 두 작업이 취소 플래그를 공유하지 않도록 거부한다.
fn begin_zip_operation() -> Result<Arc<AtomicBool>, String> {
    let mut state = zip_operation_state()
        .lock()
        .map_err(|_| "Failed to lock zip operation state".to_string())?;

    if state.is_some() {
        return Err("Another archive operation is already in progress.".to_string());
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    *state = Some(cancel_flag.clone());
    Ok(cancel_flag)
}

// 같은 플래그(ptr_eq)일 때만 비운다. 늦게 끝난 이전 작업이 새 작업의 등록을 지우지 않게 하기 위해서이다.
fn end_zip_operation(cancel_flag: &Arc<AtomicBool>) {
    if let Ok(mut state) = zip_operation_state().lock() {
        if state
            .as_ref()
            .is_some_and(|active_flag| Arc::ptr_eq(active_flag, cancel_flag))
        {
            *state = None;
        }
    }
}

// 해제는 취소 대상이 아니므로 작업 상태를 등록하지 않는다.
#[tauri::command(rename_all = "snake_case")]
pub async fn extract_zip(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || extract_zip_archive(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn extract_zip_entries(
    path: String,
    target_dir: String,
    entries: Vec<ZipEntrySelection>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || extract_selected_zip_entries(&path, &target_dir, &entries))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_zip(
    app: tauri::AppHandle,
    path: String,
    distribution: Option<bool>,
) -> Result<String, String> {
    let cancel_flag = begin_zip_operation()?;
    tokio::task::spawn_blocking(move || {
        let result = create_zip_archive(&app, &path, distribution.unwrap_or(false), &cancel_flag);
        end_zip_operation(&cancel_flag);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_zip_from_paths(
    app: tauri::AppHandle,
    paths: Vec<String>,
    target_dir: String,
    archive_name: String,
    distribution: Option<bool>,
) -> Result<String, String> {
    let cancel_flag = begin_zip_operation()?;
    tokio::task::spawn_blocking(move || {
        let result = create_zip_archive_from_paths(
            &app,
            &paths,
            &target_dir,
            &archive_name,
            distribution.unwrap_or(false),
            &cancel_flag,
        );
        end_zip_operation(&cancel_flag);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 진행 중인 압축에 취소를 요청한다. 플래그만 세우며, 실제 중단은 압축 루프가 확인할 때 일어난다.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_zip_operation() -> Result<(), String> {
    let state = zip_operation_state()
        .lock()
        .map_err(|_| "Failed to lock zip operation state".to_string())?;

    if let Some(cancel_flag) = state.as_ref() {
        cancel_flag.store(true, Ordering::SeqCst);
    }

    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn preview_zip_archive(path: String) -> Result<ZipArchivePreview, String> {
    tokio::task::spawn_blocking(move || preview_zip_archive_sync(&path))
        .await
        .map_err(|e| e.to_string())?
}
