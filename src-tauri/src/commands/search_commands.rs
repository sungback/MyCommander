use crate::commands::fs::checksum::{request_cancel, CancelGuard};
use crate::commands::fs::duplicates::is_provider_dir;
use crate::commands::fs::metadata::{classify_storage_paths, StorageKind};
use serde::Serialize;
use std::path::Path;
use tauri::ipc::Channel;

#[path = "search_commands/config.rs"]
mod config;
#[path = "search_commands/content.rs"]
mod content;
#[path = "search_commands/matchers.rs"]
mod matchers;
#[path = "search_commands/runner.rs"]
mod runner;

use config::{build_search_regex, build_wildcard_patterns, SearchConfig, SearchConfigInput};

#[cfg(test)]
pub(crate) use matchers::{
    matches_entry_kind, matches_extensions, matches_modified_range, matches_query, matches_size,
};

#[derive(Serialize, Clone)]
pub struct SearchResult {
    name: String,
    path: String,
    size: Option<u64>,
    is_dir: bool,
    // 내용 검색에서 처음 일치한 줄의 번호(1부터)와 일치 위치 주변 내용
    #[serde(skip_serializing_if = "Option::is_none")]
    line_number: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line_text: Option<String>,
}

/// 내용 검색에서 읽지 않고 건너뛴 항목 수. 결과가 완전하지 않을 수 있음을 화면에 알리는 데 쓴다.
#[derive(Serialize, Clone, Default)]
pub struct SearchSkipped {
    binary: usize,
    too_large: usize,
    // 권한·읽기 오류와 민감 경로 차단
    unreadable: usize,
    // 클라우드 폴더와 아직 내려받지 않은 클라우드 파일
    cloud: usize,
    // 옵션으로 제외한 node_modules·target 폴더
    dependency_dirs: usize,
}

#[derive(Serialize, Clone)]
#[serde(tag = "type", content = "payload")]
pub enum SearchEvent {
    ResultBatch(Vec<SearchResult>),
    Progress {
        current_dir: String,
    },
    Finished {
        total_matches: usize,
        skipped: SearchSkipped,
    },
    #[allow(dead_code)]
    Error(String),
}

/// 폴더 아래를 검색해 결과를 `on_event`로 나눠 보낸다. 검색이 끝나기 전에 반환하며, `job_id`가 있으면 `cancel_search`로 멈출 수 있다.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
pub async fn search_files(
    start_path: String,
    query: String,
    use_regex: bool,
    case_sensitive: Option<bool>,
    include_hidden: Option<bool>,
    scope: Option<String>,
    entry_kind: Option<String>,
    extensions: Option<Vec<String>>,
    min_size_bytes: Option<u64>,
    max_size_bytes: Option<u64>,
    modified_after_ms: Option<u64>,
    modified_before_ms: Option<u64>,
    max_results: Option<usize>,
    exclude_dependency_dirs: Option<bool>,
    job_id: Option<String>,
    on_event: Channel<SearchEvent>,
) -> Result<(), String> {
    let raw_query = query.clone();
    let config = SearchConfig::from_input(SearchConfigInput {
        query,
        use_regex,
        case_sensitive,
        include_hidden,
        scope,
        entry_kind,
        extensions,
        min_size_bytes,
        max_size_bytes,
        modified_after_ms,
        modified_before_ms,
        max_results,
        exclude_dependency_dirs,
    });
    let re = build_search_regex(&raw_query, &config);
    // 컴파일에 실패한 정규식을 "결과 없음"으로 보이게 하지 않는다.
    if (config.use_regex || config.is_content_search()) && re.is_none() {
        return Err(format!("Invalid regular expression: {raw_query}"));
    }
    let wildcard_patterns = build_wildcard_patterns(&config);
    let guard = job_id.as_deref().map(CancelGuard::register).transpose()?;

    // 클라우드 폴더의 파일을 읽으면 내려받기가 일어날 수 있어 내용 검색은 거부한다.
    if config.is_content_search() {
        let storage = classify_storage_paths(vec![start_path.clone()]).await?;
        if is_provider_dir(Path::new(&start_path))
            || storage.first() == Some(&StorageKind::Provider)
        {
            return Err("File contents cannot be searched in cloud folders.".to_string());
        }
    }

    tokio::task::spawn_blocking(move || {
        // 이 명령은 검색이 끝나기 전에 반환하므로, 취소 등록이 검색 내내 유지되게 guard를 여기로 옮긴다.
        let guard = guard;
        let cancel = guard.as_ref().map(|guard| guard.flag.as_ref());
        runner::run_search(start_path, config, re, wildcard_patterns, cancel, on_event);
    });

    Ok(())
}

/// 실행 중인 검색에 취소를 요청한다. 이미 끝났거나 없는 job_id는 오류 없이 무시한다.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_search(job_id: String) -> Result<(), String> {
    request_cancel(&job_id)
}

#[cfg(test)]
#[path = "search_commands_tests.rs"]
mod search_commands_tests;
