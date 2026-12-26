use super::{
    matches_entry_kind, matches_extensions, matches_modified_range, matches_query, matches_size,
};
use glob::Pattern;
use regex::Regex;

#[test]
fn plain_text_search_preserves_case() {
    assert!(matches_query(
        "Report.txt",
        "Report",
        true,
        false,
        None,
        &[]
    ));
    assert!(!matches_query(
        "Report.txt",
        "report",
        true,
        false,
        None,
        &[]
    ));
}

#[test]
fn wildcard_search_preserves_case() {
    let patterns = vec![Pattern::new("*.TXT").expect("valid pattern")];

    assert!(matches_query(
        "README.TXT",
        "*.TXT",
        true,
        false,
        None,
        &patterns
    ));
    assert!(!matches_query(
        "readme.txt",
        "*.TXT",
        true,
        false,
        None,
        &patterns
    ));
}

#[test]
fn regex_search_keeps_existing_behavior() {
    let regex = Regex::new("^[A-Z]+\\.txt$").expect("valid regex");

    assert!(matches_query(
        "README.txt",
        "^[A-Z]+\\.txt$",
        true,
        true,
        Some(&regex),
        &[]
    ));
    assert!(!matches_query(
        "readme.txt",
        "^[A-Z]+\\.txt$",
        true,
        true,
        Some(&regex),
        &[]
    ));
}

#[test]
fn plain_text_search_can_ignore_case() {
    assert!(matches_query(
        "report.txt",
        "REPORT",
        false,
        false,
        None,
        &[]
    ));
}

#[test]
fn entry_kind_filter_matches_expected_types() {
    assert!(matches_entry_kind(true, "all"));
    assert!(matches_entry_kind(false, "files"));
    assert!(!matches_entry_kind(true, "files"));
    assert!(matches_entry_kind(true, "directories"));
    assert!(!matches_entry_kind(false, "directories"));
}

#[test]
fn extension_filter_normalizes_to_lowercase() {
    assert!(matches_extensions(
        "Report.TXT",
        false,
        &[String::from("txt")]
    ));
    assert!(!matches_extensions(
        "Report.md",
        false,
        &[String::from("txt")]
    ));
    assert!(!matches_extensions("docs", true, &[String::from("txt")]));
}

#[test]
fn size_filter_respects_min_and_max() {
    assert!(matches_size(Some(1024), Some(100), Some(2048)));
    assert!(!matches_size(Some(50), Some(100), Some(2048)));
    assert!(!matches_size(Some(4096), Some(100), Some(2048)));
}

#[test]
fn modified_filter_respects_range() {
    assert!(matches_modified_range(Some(1500), Some(1000), Some(2000)));
    assert!(!matches_modified_range(Some(500), Some(1000), Some(2000)));
    assert!(!matches_modified_range(Some(2500), Some(1000), Some(2000)));
}

#[tokio::test]
async fn invalid_regex_is_an_error_not_an_empty_result() {
    let result = super::search_files(
        std::env::temp_dir().to_string_lossy().into_owned(),
        "(".to_string(),
        true,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        tauri::ipc::Channel::new(|_| Ok(())),
    )
    .await;

    assert!(result.is_err());
}

mod content_search {
    use super::super::config::{
        build_search_regex, build_wildcard_patterns, SearchConfig, SearchConfigInput,
    };
    use super::super::runner::{run_search, shorten_line};
    use super::super::SearchEvent;
    use serde_json::Value;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use tauri::ipc::{Channel, InvokeResponseBody};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "mycommander-search-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_file(dir: &Path, name: &str, content: &[u8]) {
        let path = dir.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }

    fn input(scope: &str, query: &str) -> SearchConfigInput {
        SearchConfigInput {
            query: query.to_string(),
            use_regex: false,
            case_sensitive: None,
            include_hidden: None,
            scope: Some(scope.to_string()),
            entry_kind: None,
            extensions: None,
            min_size_bytes: None,
            max_size_bytes: None,
            modified_after_ms: None,
            modified_before_ms: None,
            max_results: None,
            exclude_dependency_dirs: None,
        }
    }

    // 찾은 결과(이름순)와 Finished 내용을 돌려준다.
    fn run(
        root: &Path,
        input: SearchConfigInput,
        cancel: Option<&AtomicBool>,
    ) -> (Vec<Value>, Value) {
        let (mut results, finished) = run_in_walk_order(root, input, cancel);
        results.sort_by_key(|result| result["name"].as_str().unwrap().to_string());
        (results, finished)
    }

    // 화면에 보낸 순서 그대로 돌려준다.
    fn run_in_walk_order(
        root: &Path,
        input: SearchConfigInput,
        cancel: Option<&AtomicBool>,
    ) -> (Vec<Value>, Value) {
        let events = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = events.clone();
        let channel: Channel<SearchEvent> = Channel::new(move |body| {
            if let InvokeResponseBody::Json(json) = body {
                sink.lock()
                    .unwrap()
                    .push(serde_json::from_str(&json).unwrap());
            }
            Ok(())
        });
        let config = SearchConfig::from_input(input);
        let re = build_search_regex(&config.query, &config);
        let patterns = build_wildcard_patterns(&config);
        run_search(
            root.to_string_lossy().into_owned(),
            config,
            re,
            patterns,
            cancel,
            channel,
        );

        let events = events.lock().unwrap();
        let results: Vec<Value> = events
            .iter()
            .filter(|event| event["type"] == "ResultBatch")
            .flat_map(|event| event["payload"].as_array().unwrap().clone())
            .collect();
        let finished = events.last().unwrap();
        assert_eq!(finished["type"], "Finished");
        (results, finished["payload"].clone())
    }

    fn names(results: &[Value]) -> Vec<&str> {
        results
            .iter()
            .map(|result| result["name"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn reports_the_first_matching_line() {
        let dir = temp_dir();
        write_file(
            &dir,
            "a.py",
            b"import os\r\n  import seaborn\r\nimport seaborn\r\n",
        );
        write_file(&dir, "seaborn.txt", b"nothing here");

        let (results, finished) = run(&dir, input("content", "seaborn"), None);

        assert_eq!(names(&results), ["a.py"]);
        assert_eq!(results[0]["line_number"], 2);
        assert_eq!(results[0]["line_text"], "import seaborn");
        assert_eq!(finished["total_matches"], 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn plain_query_is_literal_and_regex_is_applied_per_line() {
        let dir = temp_dir();
        write_file(&dir, "a.sql", b"SELECT * FROM t");
        write_file(&dir, "b.sql", b"SELECT id FROM t");
        write_file(&dir, "bom.txt", b"\xEF\xBB\xBFfirst\nsecond");

        let (results, _) = run(&dir, input("content", "SELECT *"), None);
        assert_eq!(names(&results), ["a.sql"]);

        let mut ignore_case = input("content", "select *");
        ignore_case.case_sensitive = Some(false);
        assert_eq!(names(&run(&dir, ignore_case, None).0), ["a.sql"]);

        let mut regex = input("content", "^(first|SELECT \\w+)");
        regex.use_regex = true;
        assert_eq!(names(&run(&dir, regex, None).0), ["b.sql", "bom.txt"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_korean_text_in_legacy_encodings() {
        let dir = temp_dir();
        let (euc_kr, _, _) = encoding_rs::EUC_KR.encode("제목\n한글 자료");
        write_file(&dir, "euc-kr.txt", &euc_kr);
        let mut utf16 = vec![0xFF, 0xFE];
        utf16.extend("한글 자료".encode_utf16().flat_map(u16::to_le_bytes));
        write_file(&dir, "utf16.txt", &utf16);
        write_file(&dir, "utf8.txt", "한글 자료".as_bytes());

        let (results, _) = run(&dir, input("content", "한글"), None);

        assert_eq!(names(&results), ["euc-kr.txt", "utf16.txt", "utf8.txt"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn counts_binary_and_oversized_files_that_pass_the_filters() {
        let dir = temp_dir();
        write_file(&dir, "a.bin", b"needle\0needle");
        write_file(&dir, "b.pdf", b"%PDF-1.7 needle");
        write_file(&dir, "big.txt", &vec![b'a'; 5 * 1024 * 1024 + 1]);
        write_file(&dir, "ok.txt", b"needle");

        let (results, finished) = run(&dir, input("content", "needle"), None);
        assert_eq!(names(&results), ["ok.txt"]);
        assert_eq!(finished["skipped"]["binary"], 2);
        assert_eq!(finished["skipped"]["too_large"], 1);

        let mut only_txt = input("content", "needle");
        only_txt.extensions = Some(vec!["txt".to_string()]);
        let (_, finished) = run(&dir, only_txt, None);
        assert_eq!(finished["skipped"]["binary"], 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn does_not_enter_hidden_folders_unless_requested() {
        let dir = temp_dir();
        write_file(&dir, ".git/config", b"needle");
        write_file(&dir, "ok.txt", b"needle");

        let mut options = input("content", "needle");
        options.include_hidden = Some(false);

        assert_eq!(names(&run(&dir, options, None).0), ["ok.txt"]);
        assert_eq!(
            names(&run(&dir, input("content", "needle"), None).0),
            ["config", "ok.txt"]
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn name_and_path_searches_skip_hidden_folders_unless_requested() {
        let dir = temp_dir();
        write_file(&dir, ".cache/needle.txt", b"");
        write_file(&dir, "needle.md", b"");

        for scope in ["name", "path"] {
            let mut options = input(scope, "needle");
            options.include_hidden = Some(false);

            assert_eq!(names(&run(&dir, options, None).0), ["needle.md"]);
            assert_eq!(
                names(&run(&dir, input(scope, "needle"), None).0),
                ["needle.md", "needle.txt"]
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    // CloudStorage는 macOS에만 있는 폴더라 "/" 구분자로 판별한다. Windows는 파일 속성으로 거른다.
    #[cfg(unix)]
    #[test]
    fn does_not_enter_cloud_folders() {
        let dir = temp_dir();
        write_file(&dir, "Library/CloudStorage/Drive/a.txt", b"needle");
        write_file(&dir, "ok.txt", b"needle");

        let (results, finished) = run(&dir, input("content", "needle"), None);

        assert_eq!(names(&results), ["ok.txt"]);
        assert_eq!(finished["skipped"]["cloud"], 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn ignores_links_and_pipes() {
        let dir = temp_dir();
        write_file(&dir, "real.txt", b"needle");
        std::os::unix::fs::symlink(dir.join("real.txt"), dir.join("link.txt")).unwrap();
        // 파이프를 열면 쓰는 쪽이 나타날 때까지 멈추므로, 열지 않아야 이 테스트가 끝난다.
        let status = std::process::Command::new("mkfifo")
            .arg(dir.join("pipe.txt"))
            .status()
            .unwrap();
        assert!(status.success());

        let (results, _) = run(&dir, input("content", "needle"), None);

        assert_eq!(names(&results), ["real.txt"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cancelled_search_stops_for_every_scope() {
        let dir = temp_dir();
        write_file(&dir, "needle.txt", b"needle");
        let cancel = AtomicBool::new(true);

        for scope in ["name", "content"] {
            let (results, _) = run(&dir, input(scope, "needle"), Some(&cancel));
            assert!(results.is_empty());
            let (results, _) = run(&dir, input(scope, "needle"), None);
            assert_eq!(names(&results), ["needle.txt"]);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    // 내용 검색 속도 측정. 평소에는 건너뛰고, 아래처럼 직접 실행한다(읽기만 한다).
    // SEARCH_BENCH_DIR=<폴더> [SEARCH_BENCH_QUERY=<검색어>] [SEARCH_BENCH_OUT=<결과 파일>] [SEARCH_BENCH_EXCLUDE=1] \
    //   cargo test --release --manifest-path src-tauri/Cargo.toml bench_content_search -- --ignored --nocapture
    #[test]
    #[ignore = "SEARCH_BENCH_DIR가 필요한 측정용"]
    fn bench_content_search() {
        let root = PathBuf::from(std::env::var("SEARCH_BENCH_DIR").expect("SEARCH_BENCH_DIR"));
        let query = std::env::var("SEARCH_BENCH_QUERY")
            .unwrap_or_else(|_| "no-such-text-7f3a9c".to_string());
        for round in 1..=3 {
            let mut options = input("content", &query);
            // 상한에 걸려 일찍 끝나면 실행마다 읽는 양이 달라진다.
            options.max_results = Some(usize::MAX);
            options.exclude_dependency_dirs =
                Some(std::env::var_os("SEARCH_BENCH_EXCLUDE").is_some());
            let started = std::time::Instant::now();
            let (results, finished) = run(&root, options, None);
            println!(
                "round {round}: {:.2}s, matches {}, skipped {}",
                started.elapsed().as_secs_f64(),
                results.len(),
                finished["skipped"]
            );
            if let Ok(out) = std::env::var("SEARCH_BENCH_OUT") {
                let mut lines: Vec<String> = results.iter().map(Value::to_string).collect();
                lines.sort();
                lines.push(finished.to_string());
                std::fs::write(out, lines.join("\n")).unwrap();
            }
        }
    }

    #[test]
    fn parallel_reads_keep_walk_order_and_result_limit() {
        let dir = temp_dir();
        // 여러 묶음에 걸치도록 만들고, 앞 파일일수록 크게 해 늦게 끝나게 한다.
        for index in 0..200 {
            let mut content = b"needle\n".to_vec();
            content.resize((200 - index) * 1024, b'a');
            write_file(&dir, &format!("needle-{index:03}.txt"), &content);
        }

        let (walk_order, _) = run_in_walk_order(&dir, input("name", "needle"), None);
        let (all, finished) = run_in_walk_order(&dir, input("content", "needle"), None);
        assert_eq!(names(&all), names(&walk_order));
        assert_eq!(finished["total_matches"], 200);

        let mut limited = input("content", "needle");
        limited.max_results = Some(70);
        let (first, finished) = run_in_walk_order(&dir, limited, None);
        assert_eq!(names(&first), names(&walk_order)[..70]);
        assert_eq!(finished["total_matches"], 70);
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn excluding(scope: &str) -> SearchConfigInput {
        let mut options = input(scope, "needle");
        options.exclude_dependency_dirs = Some(true);
        options
    }

    #[test]
    fn content_search_can_skip_dependency_and_build_folders() {
        let dir = temp_dir();
        write_file(&dir, "node_modules/pkg/needle-dep.js", b"needle");
        write_file(&dir, "rust/Cargo.toml", b"");
        write_file(&dir, "rust/target/needle-rust.txt", b"needle");
        write_file(&dir, "java/pom.xml", b"");
        write_file(&dir, "java/target/needle-java.txt", b"needle");
        // 표시 파일이 없는 target은 사용자가 만든 폴더일 수 있다.
        write_file(&dir, "docs/target/needle-own.txt", b"needle");
        write_file(&dir, "src/node_modules.txt", b"needle");

        let (results, finished) = run(&dir, excluding("content"), None);
        assert_eq!(names(&results), ["needle-own.txt", "node_modules.txt"]);
        assert_eq!(finished["skipped"]["dependency_dirs"], 3);

        let (results, finished) = run(&dir, input("content", "needle"), None);
        assert_eq!(results.len(), 5);
        assert_eq!(finished["skipped"]["dependency_dirs"], 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn dependency_folders_are_skipped_in_every_scope_but_not_as_the_start_folder() {
        let dir = temp_dir();
        write_file(&dir, "node_modules/pkg/needle.js", b"needle");

        let (results, _) = run(&dir.join("node_modules"), excluding("content"), None);
        assert_eq!(names(&results), ["needle.js"]);

        for scope in ["name", "path"] {
            let (results, finished) = run(&dir, excluding(scope), None);
            assert!(results.is_empty());
            assert_eq!(finished["skipped"]["dependency_dirs"], 1);
            assert_eq!(
                names(&run(&dir, input(scope, "needle"), None).0),
                ["needle.js"]
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn long_lines_are_cut_on_character_boundaries() {
        let line = format!("{}찾기{}", "가".repeat(1000), "나".repeat(1000));
        let start = line.find("찾기").unwrap();

        let text = shorten_line(&line, start);

        assert!(text.starts_with("…가") && text.ends_with("나…"));
        assert!(text.contains("찾기"));
        assert_eq!(text.chars().count(), 202);
        assert_eq!(shorten_line("  짧은 줄  ", 2), "짧은 줄");
    }
}
