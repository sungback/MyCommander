//! 검색 조건 정규화. 프런트엔드 입력의 기본값을 채우고 정규식·와일드카드 매처를 만든다.

use glob::Pattern;
use regex::{Regex, RegexBuilder};

const DEFAULT_SEARCH_MAX_RESULTS: usize = 5000;

#[derive(Clone)]
pub(crate) struct SearchConfig {
    pub(crate) query: String,
    pub(crate) use_regex: bool,
    pub(crate) case_sensitive: bool,
    pub(crate) include_hidden: bool,
    pub(crate) scope: String,
    pub(crate) entry_kind: String,
    pub(crate) extensions: Vec<String>,
    pub(crate) min_size_bytes: Option<u64>,
    pub(crate) max_size_bytes: Option<u64>,
    pub(crate) modified_after_ms: Option<u64>,
    pub(crate) modified_before_ms: Option<u64>,
    pub(crate) max_results: usize,
    // 내용 검색에서 node_modules와 빌드용 target 폴더를 건너뛴다.
    pub(crate) exclude_dependency_dirs: bool,
}

impl SearchConfig {
    /// 이름·경로가 아니라 파일 내용을 찾는 검색인지 여부.
    pub(crate) fn is_content_search(&self) -> bool {
        self.scope == "content"
    }

    // 대소문자 무시 검색은 후보도 소문자로 바꿔 비교하므로 쿼리도 같은 방식으로 맞춘다.
    pub(crate) fn normalized_query(&self) -> String {
        if self.case_sensitive {
            self.query.clone()
        } else {
            self.query.to_lowercase()
        }
    }

    // 값이 없으면 대소문자 구분, 숨김 항목 포함, 이름 범위, 모든 종류를 기본으로 한다.
    pub(crate) fn from_input(input: SearchConfigInput) -> Self {
        Self {
            query: input.query.trim().to_string(),
            use_regex: input.use_regex,
            case_sensitive: input.case_sensitive.unwrap_or(true),
            include_hidden: input.include_hidden.unwrap_or(true),
            scope: input.scope.unwrap_or_else(|| "name".to_string()),
            entry_kind: input.entry_kind.unwrap_or_else(|| "all".to_string()),
            extensions: normalize_extensions(input.extensions),
            min_size_bytes: input.min_size_bytes,
            max_size_bytes: input.max_size_bytes,
            modified_after_ms: input.modified_after_ms,
            modified_before_ms: input.modified_before_ms,
            max_results: input.max_results.unwrap_or(DEFAULT_SEARCH_MAX_RESULTS),
            exclude_dependency_dirs: input.exclude_dependency_dirs.unwrap_or(false),
        }
    }
}

pub(crate) struct SearchConfigInput {
    pub(crate) query: String,
    pub(crate) use_regex: bool,
    pub(crate) case_sensitive: Option<bool>,
    pub(crate) include_hidden: Option<bool>,
    pub(crate) scope: Option<String>,
    pub(crate) entry_kind: Option<String>,
    pub(crate) extensions: Option<Vec<String>>,
    pub(crate) min_size_bytes: Option<u64>,
    pub(crate) max_size_bytes: Option<u64>,
    pub(crate) modified_after_ms: Option<u64>,
    pub(crate) modified_before_ms: Option<u64>,
    pub(crate) max_results: Option<usize>,
    pub(crate) exclude_dependency_dirs: Option<bool>,
}

// 앞의 "."과 대소문자 차이를 없애 matches_extensions의 소문자 비교와 맞춘다.
fn normalize_extensions(extensions: Option<Vec<String>>) -> Vec<String> {
    extensions
        .unwrap_or_default()
        .into_iter()
        .map(|value| value.trim().trim_start_matches('.').to_lowercase())
        .filter(|value| !value.is_empty())
        .collect()
}

/// 정규식이 아니거나 컴파일에 실패하면 None. 실패 시 matches_query는 아무것도 매치하지 않는다.
/// 내용 검색은 일반 검색어도 글자 그대로 찾는 정규식으로 만든다(대소문자 무시와 일치 위치 계산을 한 방식으로 처리).
pub(crate) fn build_search_regex(query: &str, config: &SearchConfig) -> Option<Regex> {
    let pattern = if config.use_regex {
        query.to_string()
    } else if config.is_content_search() {
        regex::escape(&config.query)
    } else {
        return None;
    };

    RegexBuilder::new(&pattern)
        .case_insensitive(!config.case_sensitive)
        .build()
        .ok()
}

/// ";"로 구분한 패턴 중 "*" 또는 "?"가 들어 있는 것만 와일드카드로 쓴다. 없으면 일반 부분 문자열 검색으로 넘어간다.
/// 내용 검색에서는 "SELECT *" 같은 검색어를 글자 그대로 찾도록 와일드카드를 쓰지 않는다.
pub(crate) fn build_wildcard_patterns(config: &SearchConfig) -> Vec<Pattern> {
    if config.use_regex || config.is_content_search() || config.query.is_empty() {
        return Vec::new();
    }

    config
        .query
        .split(';')
        .map(str::trim)
        .filter(|pattern| !pattern.is_empty())
        .filter(|pattern| pattern.contains('*') || pattern.contains('?'))
        .map(|pattern| {
            // 대소문자 무시일 때 후보 이름이 소문자로 변환되므로 패턴도 소문자로 맞춘다.
            if config.case_sensitive {
                pattern.to_string()
            } else {
                pattern.to_lowercase()
            }
        })
        .filter_map(|pattern| Pattern::new(&pattern).ok())
        .collect()
}
