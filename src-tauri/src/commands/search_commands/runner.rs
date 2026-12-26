//! 검색 실행 루프. 디렉터리를 순회하며 조건에 맞는 항목을 Channel로 나눠 보낸다.

use super::config::SearchConfig;
use super::content::{Candidate, ContentBatch};
use super::matchers::{
    matches_entry_kind, matches_extensions, matches_modified_range, matches_query, matches_size,
};
use super::{SearchEvent, SearchResult, SearchSkipped};
use crate::commands::fs::duplicates::is_provider_dir;
use crate::commands::fs::metadata::is_hidden_entry;
use glob::Pattern;
use regex::Regex;
use std::cell::Cell;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use walkdir::{DirEntry, WalkDir};

// 결과에 보여 줄 일치 줄의 최대 글자 수와, 그중 일치 위치 앞에 남길 글자 수
const LINE_TEXT_MAX_CHARS: usize = 200;
const LINE_TEXT_LEADING_CHARS: usize = 40;

/// 동기식으로 순회한다. 결과는 배치로, 진행 상황은 주기적으로 보내고 마지막에 Finished를 보낸다.
/// `cancel`이 켜지면 다음 항목으로 넘어가기 전에 멈추고, 그때까지의 결과로 Finished를 보낸다.
pub(crate) fn run_search(
    start_path: String,
    config: SearchConfig,
    re: Option<Regex>,
    wildcard_patterns: Vec<Pattern>,
    cancel: Option<&AtomicBool>,
    on_event: Channel<SearchEvent>,
) {
    let normalized_query = config.normalized_query();
    let mut results_batch = Vec::new();
    let mut total_matches = 0;
    let mut last_progress_time = Instant::now();
    let is_content_search = config.is_content_search();
    let mut skipped = SearchSkipped::default();
    let skipped_cloud_dirs = Cell::new(0);
    let skipped_dependency_dirs = Cell::new(0);
    let mut content = is_content_search.then(|| ContentBatch::new(Path::new(&start_path)));
    let walker = WalkDir::new(&start_path).into_iter().filter_entry(|entry| {
        should_descend(
            &config,
            entry,
            &skipped_cloud_dirs,
            &skipped_dependency_dirs,
        )
    });

    let mut limit_reached = false;

    for entry in walker {
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            break;
        }

        // 모아 둔 파일을 읽을 때가 됐으면 다음 항목보다 먼저 읽는다.
        if let Some(batch) = content.as_mut().filter(|batch| batch.is_ready()) {
            limit_reached = batch.flush(
                re.as_ref(),
                cancel,
                config.max_results,
                &mut results_batch,
                &mut total_matches,
                &mut skipped,
            );
            if limit_reached {
                break;
            }
        }

        // 권한 오류 등으로 읽을 수 없는 항목은 건너뛰고 검색을 계속한다.
        let Ok(entry) = entry else {
            if let Some(batch) = content.as_mut() {
                batch.push(Candidate::WalkError);
            }
            continue;
        };
        let path = entry.path();

        // 이벤트가 너무 자주 가지 않도록 진행 표시는 100ms마다만 보낸다.
        if last_progress_time.elapsed() > Duration::from_millis(100) {
            let _ = on_event.send(SearchEvent::Progress {
                current_dir: path.parent().unwrap_or(path).to_string_lossy().into_owned(),
            });
            // 일치 항목이 드물어도 배치가 찰 때까지 기다리지 않고 보여 준다.
            if !results_batch.is_empty() {
                let _ = on_event.send(SearchEvent::ResultBatch(std::mem::take(&mut results_batch)));
            }
            last_progress_time = Instant::now();
        }

        // 내용 검색은 일반 파일만 읽는다. 링크는 중복이 되고, 파이프 같은 특수 파일은 여는 순간 멈출 수 있다.
        if is_content_search && !entry.file_type().is_file() {
            continue;
        }

        let file_name = entry.file_name().to_string_lossy().into_owned();
        let metadata = entry.metadata().ok();
        let is_dir = metadata
            .as_ref()
            .map(|value| value.is_dir())
            .unwrap_or(entry.file_type().is_dir());

        if !should_visit_entry(&config, &file_name, is_dir, metadata.as_ref()) {
            continue;
        }

        let modified_ms = metadata
            .as_ref()
            .and_then(|value| value.modified().ok())
            .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|value| value.as_millis() as u64);
        let size = metadata.as_ref().map(|value| value.len());

        if !matches_size(size, config.min_size_bytes, config.max_size_bytes)
            || !matches_modified_range(
                modified_ms,
                config.modified_after_ms,
                config.modified_before_ms,
            )
        {
            continue;
        }

        if let Some(batch) = content.as_mut() {
            batch.push(Candidate::File {
                name: file_name,
                path: entry.into_path(),
                metadata: metadata.map(Box::new),
            });
            continue;
        }

        let search_candidate = if config.scope == "path" {
            path.to_string_lossy().into_owned()
        } else {
            file_name.clone()
        };
        let normalized_candidate = if config.case_sensitive {
            search_candidate
        } else {
            search_candidate.to_lowercase()
        };

        if matches_query(
            &normalized_candidate,
            &normalized_query,
            config.case_sensitive,
            config.use_regex,
            re.as_ref(),
            &wildcard_patterns,
        ) {
            results_batch.push(SearchResult {
                name: file_name,
                path: path.to_string_lossy().into_owned(),
                size,
                is_dir,
                line_number: None,
                line_text: None,
            });

            total_matches += 1;

            // 결과는 50개씩 묶어 보내 IPC 호출 수를 줄인다.
            if results_batch.len() >= 50 {
                let _ = on_event.send(SearchEvent::ResultBatch(results_batch.clone()));
                results_batch.clear();
            }

            if total_matches >= config.max_results {
                break;
            }
        }
    }

    // 순회가 끝난 뒤 남은 파일을 읽는다.
    if let Some(batch) = content.as_mut().filter(|_| !limit_reached) {
        batch.flush(
            re.as_ref(),
            cancel,
            config.max_results,
            &mut results_batch,
            &mut total_matches,
            &mut skipped,
        );
    }

    if !results_batch.is_empty() {
        let _ = on_event.send(SearchEvent::ResultBatch(results_batch));
    }

    skipped.cloud += skipped_cloud_dirs.get();
    skipped.dependency_dirs = skipped_dependency_dirs.get();
    let _ = on_event.send(SearchEvent::Finished {
        total_matches,
        skipped,
    });
}

// 하위 항목까지 통째로 제외할 폴더를 거른다. 시작 폴더는 사용자가 직접 고른 것이라 제외하지 않는다.
// 숨김 폴더는 모든 검색에서, 클라우드·의존성 폴더는 파일을 읽는 내용 검색에서만 제외한다.
fn should_descend(
    config: &SearchConfig,
    entry: &DirEntry,
    skipped_cloud_dirs: &Cell<usize>,
    skipped_dependency_dirs: &Cell<usize>,
) -> bool {
    if entry.depth() == 0 || !entry.file_type().is_dir() {
        return true;
    }

    if !config.include_hidden {
        let name = entry.file_name().to_string_lossy();
        let is_hidden = match entry.metadata() {
            Ok(metadata) => is_hidden_entry(&name, &metadata),
            Err(_) => name.starts_with('.'),
        };
        if is_hidden {
            return false;
        }
    }

    if config.is_content_search() && is_provider_dir(entry.path()) {
        skipped_cloud_dirs.set(skipped_cloud_dirs.get() + 1);
        return false;
    }

    if config.is_content_search() && config.exclude_dependency_dirs && is_dependency_dir(entry) {
        skipped_dependency_dirs.set(skipped_dependency_dirs.get() + 1);
        return false;
    }

    true
}

// "target"은 흔한 이름이라 옆에 Cargo나 Maven 설정 파일이 있을 때만 빌드 폴더로 본다.
fn is_dependency_dir(entry: &DirEntry) -> bool {
    let name = entry.file_name();
    if name == "node_modules" {
        return true;
    }
    name == "target"
        && entry.path().parent().is_some_and(|parent| {
            ["Cargo.toml", "pom.xml"]
                .iter()
                .any(|marker| parent.join(marker).is_file())
        })
}

// 처음 일치한 줄의 번호(1부터)와 표시용으로 줄인 내용을 돌려준다.
pub(super) fn find_first_line(text: &str, regex: &Regex) -> Option<(usize, String)> {
    text.lines().enumerate().find_map(|(index, line)| {
        regex
            .find(line)
            .map(|found| (index + 1, shorten_line(line, found.start())))
    })
}

// 한 줄이 수 MB일 수 있어(노트북의 base64, 압축된 JS) 일치 위치 주변만 남긴다.
// 한글 중간을 자르지 않도록 바이트가 아니라 글자 단위로 센다. match_start는 글자 경계여야 한다.
pub(super) fn shorten_line(line: &str, match_start: usize) -> String {
    let start = line[..match_start]
        .char_indices()
        .rev()
        .nth(LINE_TEXT_LEADING_CHARS - 1)
        .map_or(0, |(index, _)| index);
    let visible = &line[start..];
    let end = visible
        .char_indices()
        .nth(LINE_TEXT_MAX_CHARS)
        .map(|(index, _)| index);
    let text = visible[..end.unwrap_or(visible.len())].trim();
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end.is_some() { "…" } else { "" };
    format!("{prefix}{text}{suffix}")
}

fn should_visit_entry(
    config: &SearchConfig,
    file_name: &str,
    is_dir: bool,
    metadata: Option<&std::fs::Metadata>,
) -> bool {
    // 메타데이터를 읽지 못한 항목은 이름이 "."으로 시작할 때만 숨김으로 본다.
    if !config.include_hidden {
        match metadata {
            Some(metadata) if is_hidden_entry(file_name, metadata) => return false,
            None if file_name.starts_with('.') => return false,
            _ => {}
        }
    }

    // 내용 검색의 대상은 항상 파일이므로 종류 조건을 보지 않는다.
    (config.is_content_search() || matches_entry_kind(is_dir, &config.entry_kind))
        && matches_extensions(file_name, is_dir, &config.extensions)
}
