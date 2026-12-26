// 파일 메타데이터 계열 Tauri 명령(목록·미리보기·폴더 크기·크기 캐시) 등록 지점.
// 실제 처리는 하위 모듈이 맡고, 여기서는 명령 시그니처만 노출한다.
#[path = "metadata/dir_size/mod.rs"]
mod dir_size;
#[path = "metadata/listing.rs"]
mod listing;
#[path = "metadata/preview.rs"]
mod preview;
#[path = "metadata/size_cache.rs"]
mod size_cache;
#[path = "metadata/sqlite_preview.rs"]
mod sqlite_preview;
#[path = "metadata/storage_kind.rs"]
mod storage_kind;

pub(crate) use dir_size::{is_network_filesystem, scan_path_size_for_space_check};
pub use dir_size::{DirSizeScanState, DirectorySizeEstimate, DirectorySizeScanResult};
pub(crate) use listing::is_hidden_entry;
pub use listing::FileEntry;
pub(crate) use preview::{read_searchable_text, SearchTextSkip};
pub use size_cache::{DirectorySizeCacheEntryUpdate, DirectorySizeCacheLoadResult};
pub use sqlite_preview::SqliteDatabasePreview;
pub use storage_kind::StorageKind;

#[cfg(test)]
pub(crate) use preview::{
    decode_preview_bytes, path_matches_denied_home_path, read_preview_file_binary_for_test,
    read_preview_file_content_for_test,
};
#[cfg(test)]
pub(crate) use sqlite_preview::preview_sqlite_database_for_test;

#[tauri::command(rename_all = "snake_case")]
pub async fn list_directory(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    listing::list_directory(path, show_hidden).await
}

/// 텍스트 미리보기용 읽기. `max_bytes`가 없으면 기본 한도까지만 읽고, 있으면 한도를 넘는 파일은 오류로 거부한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn read_file_content(path: String, max_bytes: Option<u64>) -> Result<String, String> {
    preview::read_file_content(path, max_bytes).await
}

/// 바이너리 미리보기용 읽기. 항상 크기 한도를 적용하며 민감 경로는 막는다.
#[tauri::command(rename_all = "snake_case")]
pub async fn read_file_binary(
    path: String,
    max_bytes: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    preview::read_file_binary(path, max_bytes).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn preview_sqlite_database(path: String) -> Result<SqliteDatabasePreview, String> {
    sqlite_preview::preview_sqlite_database(path).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn classify_storage_paths(paths: Vec<String>) -> Result<Vec<StorageKind>, String> {
    storage_kind::classify_storage_paths(paths).await
}

/// 깊이·항목 수를 제한한 빠른 폴더 크기 추정. 끝까지 보지 못하면 결과가 partial로 표시된다.
#[tauri::command(rename_all = "snake_case")]
pub async fn estimate_dir_size(
    path: String,
    max_depth: Option<usize>,
    max_entries: Option<usize>,
) -> Result<DirectorySizeEstimate, String> {
    dir_size::estimate_dir_size(path, max_depth, max_entries).await
}

/// 폴더 크기를 끝까지 계산한다. `scan_id`로 진행 이벤트를 구분하고 `cancel_dir_size_scan`으로 취소한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn scan_dir_size(
    app: tauri::AppHandle,
    state: tauri::State<'_, DirSizeScanState>,
    path: String,
    scan_id: String,
) -> Result<DirectorySizeScanResult, String> {
    dir_size::scan_dir_size(app, state.inner().clone(), path, scan_id).await
}

#[tauri::command(rename_all = "snake_case")]
pub fn cancel_dir_size_scan(
    state: tauri::State<'_, DirSizeScanState>,
    scan_id: String,
) -> Result<(), String> {
    dir_size::cancel_dir_size_scan(state.inner().clone(), scan_id)
}

// 아래 세 명령은 앱 데이터 폴더의 크기 캐시 파일을 읽고 쓴다.
#[tauri::command(rename_all = "snake_case")]
pub async fn load_dir_size_cache(
    app: tauri::AppHandle,
) -> Result<DirectorySizeCacheLoadResult, String> {
    size_cache::load_dir_size_cache(app).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn upsert_dir_size_cache_entries(
    app: tauri::AppHandle,
    entries: Vec<DirectorySizeCacheEntryUpdate>,
) -> Result<(), String> {
    size_cache::upsert_dir_size_cache_entries(app, entries).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_dir_size_cache_entries(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<(), String> {
    size_cache::delete_dir_size_cache_entries(app, paths).await
}
