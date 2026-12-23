// 배포용 ZIP에서 빼는 이름. 받는 사람에게 필요 없는 캐시·의존성과, 새어 나가면 안 되는 환경 파일이다.

// 파일·폴더·링크를 가리지 않고 이름이 같으면 뺀다. `.env.example`처럼 견본 파일은 남긴다.
const EXCLUDED_NAMES: &[&str] = &[
    ".git",
    ".venv",
    "node_modules",
    "__pycache__",
    ".ipynb_checkpoints",
    ".DS_Store",
    "Thumbs.db",
    ".env",
    ".env.local",
    ".env.development",
    ".env.production",
    ".env.test",
];

// `zip`의 와일드카드 규칙으로 뺀다. `._*`는 macOS가 외장 디스크에 만드는 부속 파일이다.
const APPLE_DOUBLE_PREFIX: &str = "._";
const EXCLUDED_PATTERNS: &[&str] = &["._*", ".env.*.local"];

/// 배포용 ZIP에서 빠지는 이름인지 확인한다. 진행률의 항목 수를 셀 때 쓴다.
pub(super) fn is_excluded_name(name: &str) -> bool {
    EXCLUDED_NAMES.contains(&name)
        || name.starts_with(APPLE_DOUBLE_PREFIX)
        || (name.starts_with(".env.") && name.ends_with(".local"))
}

/// `zip -x`에 넘길 패턴. 맨 위와 하위 폴더에 있는 항목, 그리고 폴더라면 그 안의 내용까지 뺀다.
pub(super) fn zip_exclude_patterns() -> Vec<String> {
    EXCLUDED_NAMES
        .iter()
        .chain(EXCLUDED_PATTERNS)
        .flat_map(|name| {
            [
                name.to_string(),
                format!("*/{name}"),
                format!("{name}/*"),
                format!("*/{name}/*"),
            ]
        })
        .collect()
}
