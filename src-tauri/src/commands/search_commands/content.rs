//! 내용 검색에서 파일을 여러 개씩 동시에 읽는다. 시간 대부분이 read 대기라 병렬 읽기가 효과적이다.
//! 결과는 순회 순서대로 반영하므로 순서와 최대 개수는 하나씩 읽을 때와 같다.
//! (상한에서 멈춘 경우 건너뛴 클라우드 폴더 수만 묶음 크기만큼 앞서 셀 수 있다.)

use super::runner::find_first_line;
use super::{SearchResult, SearchSkipped};
use crate::commands::fs::metadata::{is_network_filesystem, read_searchable_text, SearchTextSkip};
use rayon::prelude::*;
use rayon::{ThreadPool, ThreadPoolBuilder};
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

// 2026-12-26 측정: 내장 SSD에서 1개보다 약 2배 빠르고 4개 이상은 차이가 작다.
const CONTENT_SEARCH_THREADS: usize = 8;
// 한 번에 모아 읽는 파일 수. 클수록 첫 결과와 상한 도달 판단이 늦어진다.
const BATCH_FILES: usize = 64;
// 파일이 드문 곳에서도 결과가 늦지 않도록, 다 차지 않아도 이 시간이 지나면 읽는다.
const BATCH_WAIT: Duration = Duration::from_millis(100);

/// 순회 중 만난 내용 검색 대상. 순회 오류도 순서를 지키도록 같은 목록에 담는다.
pub(super) enum Candidate {
    File {
        name: String,
        path: PathBuf,
        // Linux에서는 Metadata가 커서 그대로 담으면 열거형 크기 경고가 난다.
        metadata: Option<Box<std::fs::Metadata>>,
    },
    WalkError,
}

enum Outcome {
    Match(SearchResult),
    Skipped(SearchTextSkip),
    NoMatch,
}

pub(super) struct ContentBatch {
    pending: Vec<Candidate>,
    // 네트워크 드라이브이거나 스레드 풀을 만들지 못하면 None이며 하나씩 읽는다.
    pool: Option<&'static ThreadPool>,
    started: Instant,
}

impl ContentBatch {
    pub(super) fn new(start_path: &Path) -> Self {
        let pool = if is_network_filesystem(start_path) {
            None
        } else {
            shared_pool()
        };
        Self {
            pending: Vec::with_capacity(BATCH_FILES),
            pool,
            started: Instant::now(),
        }
    }

    pub(super) fn push(&mut self, candidate: Candidate) {
        if self.pending.is_empty() {
            self.started = Instant::now();
        }
        self.pending.push(candidate);
    }

    pub(super) fn is_ready(&self) -> bool {
        self.pending.len() >= BATCH_FILES
            || (!self.pending.is_empty() && self.started.elapsed() >= BATCH_WAIT)
    }

    /// 모아 둔 파일을 읽어 일치 항목과 건너뛴 수를 더한다. `max_results`에 닿으면 true.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn flush(
        &mut self,
        regex: Option<&Regex>,
        cancel: Option<&AtomicBool>,
        max_results: usize,
        results: &mut Vec<SearchResult>,
        total_matches: &mut usize,
        skipped: &mut SearchSkipped,
    ) -> bool {
        let pending = std::mem::take(&mut self.pending);
        let search = |candidate| search_candidate(candidate, regex, cancel);
        let outcomes: Vec<Outcome> = match self.pool {
            Some(pool) => pool.install(|| pending.into_par_iter().map(search).collect()),
            None => pending.into_iter().map(search).collect(),
        };

        for outcome in outcomes {
            match outcome {
                Outcome::Match(result) => {
                    results.push(result);
                    *total_matches += 1;
                    if *total_matches >= max_results {
                        return true;
                    }
                }
                Outcome::Skipped(SearchTextSkip::Binary) => skipped.binary += 1,
                Outcome::Skipped(SearchTextSkip::TooLarge) => skipped.too_large += 1,
                Outcome::Skipped(SearchTextSkip::Unreadable) => skipped.unreadable += 1,
                Outcome::Skipped(SearchTextSkip::Cloud) => skipped.cloud += 1,
                Outcome::NoMatch => {}
            }
        }
        false
    }
}

fn search_candidate(
    candidate: Candidate,
    regex: Option<&Regex>,
    cancel: Option<&AtomicBool>,
) -> Outcome {
    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Outcome::NoMatch;
    }

    let Candidate::File {
        name,
        path,
        metadata,
    } = candidate
    else {
        return Outcome::Skipped(SearchTextSkip::Unreadable);
    };
    let Some(metadata) = metadata else {
        return Outcome::Skipped(SearchTextSkip::Unreadable);
    };

    match read_searchable_text(&path, &metadata) {
        Ok(text) => match regex.and_then(|regex| find_first_line(&text, regex)) {
            Some((line_number, line_text)) => Outcome::Match(SearchResult {
                name,
                path: path.to_string_lossy().into_owned(),
                size: Some(metadata.len()),
                is_dir: false,
                line_number: Some(line_number),
                line_text: Some(line_text),
            }),
            None => Outcome::NoMatch,
        },
        Err(reason) => Outcome::Skipped(reason),
    }
}

/// 크기 계산·sysinfo와 섞이지 않는 내용 검색 전용 풀.
fn shared_pool() -> Option<&'static ThreadPool> {
    static POOL: OnceLock<Option<ThreadPool>> = OnceLock::new();
    POOL.get_or_init(|| {
        ThreadPoolBuilder::new()
            .num_threads(CONTENT_SEARCH_THREADS)
            .thread_name(|index| format!("content-search-{index}"))
            .build()
            .ok()
    })
    .as_ref()
}
