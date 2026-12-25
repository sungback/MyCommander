use super::super::metadata::{
    decode_preview_bytes, is_hidden_entry, path_matches_denied_home_path,
    preview_sqlite_database_for_test, read_preview_file_binary_for_test,
    read_preview_file_content_for_test,
};
use encoding_rs::EUC_KR;
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn unique_preview_test_path(file_name: &str) -> PathBuf {
    // 병렬 테스트가 같은 시각을 읽어도 폴더를 공유하지 않도록 번호를 붙인다
    static COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let counter = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "mycommander-preview-test-{}-{}-{}",
        std::process::id(),
        suffix,
        counter
    ));
    fs::create_dir_all(&dir).unwrap();
    dir.join(file_name)
}

#[test]
fn hidden_entry_dot_prefix() {
    let dir = std::env::temp_dir();
    let metadata = fs::metadata(&dir).unwrap();
    assert!(is_hidden_entry(".hidden", &metadata));
}

#[test]
fn hidden_entry_normal_file() {
    let dir = std::env::temp_dir();
    let metadata = fs::metadata(&dir).unwrap();
    assert!(!is_hidden_entry("visible.txt", &metadata));
}

#[test]
fn decode_preview_bytes_keeps_utf8_text() {
    let decoded = decode_preview_bytes("plain utf8 text".as_bytes());
    assert_eq!(decoded, "plain utf8 text");
}

#[test]
fn decode_preview_bytes_decodes_utf16le_with_bom() {
    let mut bytes = vec![0xFF, 0xFE];
    for unit in "Hello UTF16".encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }

    let decoded = decode_preview_bytes(&bytes);
    assert_eq!(decoded, "Hello UTF16");
}

#[test]
fn decode_preview_bytes_decodes_utf16le_without_bom_when_pattern_matches() {
    let mut bytes = Vec::new();
    for unit in "Hello".encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }

    let decoded = decode_preview_bytes(&bytes);
    assert_eq!(decoded, "Hello");
}

#[test]
fn decode_preview_bytes_falls_back_to_lossy_utf8() {
    let decoded = decode_preview_bytes(&[0x66, 0x6f, 0x80, 0x6f]);
    assert_eq!(decoded, "fo\u{FFFD}o");
}

#[test]
fn decode_preview_bytes_decodes_euc_kr_text() {
    let (bytes, _, had_errors) = EUC_KR.encode("안녕하세요");
    assert!(!had_errors);

    let decoded = decode_preview_bytes(bytes.as_ref());
    assert_eq!(decoded, "안녕하세요");
}

#[test]
fn explicit_preview_read_limit_allows_tilde_notebook_names() {
    let file_path = unique_preview_test_path("~.ipynb");
    let content = r#"{"cells":[],"metadata":{}}"#;
    fs::write(&file_path, content).unwrap();

    let decoded = read_preview_file_content_for_test(&file_path, Some(5 * 1024 * 1024)).unwrap();

    assert_eq!(decoded, content);
    fs::remove_dir_all(file_path.parent().unwrap()).unwrap();
}

#[test]
fn explicit_preview_read_limit_rejects_files_over_limit() {
    let file_path = unique_preview_test_path("large.ipynb");
    fs::write(&file_path, "abcd").unwrap();

    let error = read_preview_file_content_for_test(&file_path, Some(3)).unwrap_err();

    assert_eq!(
        error,
        "파일이 너무 큽니다 (5MB 초과). 미리보기를 지원하지 않습니다."
    );
    fs::remove_dir_all(file_path.parent().unwrap()).unwrap();
}

#[test]
fn explicit_preview_read_binary_limit_allows_binary_files() {
    let file_path = unique_preview_test_path("sample.pptx");
    let content = [0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x08, 0x00];
    fs::write(&file_path, content).unwrap();

    let bytes = read_preview_file_binary_for_test(&file_path, Some(20 * 1024 * 1024)).unwrap();

    assert_eq!(bytes, content);
    fs::remove_dir_all(file_path.parent().unwrap()).unwrap();
}

#[test]
fn explicit_preview_read_binary_limit_rejects_files_over_limit() {
    let file_path = unique_preview_test_path("large.pptx");
    fs::write(&file_path, [0u8; 100]).unwrap();

    let error = read_preview_file_binary_for_test(&file_path, Some(50)).unwrap_err();

    assert!(error.contains("파일이 너무 큽니다"));
    fs::remove_dir_all(file_path.parent().unwrap()).unwrap();
}

#[test]
fn hidden_entry_dot_and_dotdot_are_not_hidden() {
    let dir = std::env::temp_dir();
    let metadata = fs::metadata(&dir).unwrap();
    assert!(!is_hidden_entry(".", &metadata));
    assert!(!is_hidden_entry("..", &metadata));
}

#[test]
fn preview_read_policy_blocks_sensitive_home_paths() {
    let home = Path::new("/Users/example");

    assert!(path_matches_denied_home_path(
        Path::new("/Users/example/.ssh/config"),
        home
    ));
    assert!(path_matches_denied_home_path(
        Path::new("/Users/example/.aws/credentials"),
        home
    ));
    assert!(path_matches_denied_home_path(
        Path::new("/Users/example/Library/Keychains/login.keychain-db"),
        home
    ));
}

#[test]
fn preview_read_policy_allows_similar_but_non_denied_paths() {
    let home = Path::new("/Users/example");

    assert!(!path_matches_denied_home_path(
        Path::new("/Users/example/Documents/.ssh-notes/config.txt"),
        home
    ));
    assert!(!path_matches_denied_home_path(
        Path::new("/Users/example/Library/Logs/app.log"),
        home
    ));
    assert!(!path_matches_denied_home_path(
        Path::new("/Users/other/.ssh/config"),
        home
    ));
}

#[test]
fn sqlite_preview_reads_schema_and_limited_sample_rows() {
    let file_path = unique_preview_test_path("sample.db");
    {
        let connection = Connection::open(&file_path).unwrap();
        connection
            .execute_batch(
                r#"
                CREATE TABLE notes (
                    id INTEGER PRIMARY KEY,
                    title TEXT NOT NULL,
                    body TEXT,
                    payload BLOB
                );
                INSERT INTO notes (title, body, payload)
                VALUES ('first', 'hello', X'010203'), ('second', NULL, X'');
                CREATE VIEW note_titles AS SELECT id, title FROM notes;
                "#,
            )
            .unwrap();
    }

    let preview = preview_sqlite_database_for_test(&file_path).unwrap();

    assert_eq!(preview.file_size, fs::metadata(&file_path).unwrap().len());
    assert_eq!(preview.max_rows_per_table, 20);
    assert!(!preview.truncated_tables);
    assert!(preview.page_size.is_some());
    assert!(preview.page_count.is_some());

    let notes = preview
        .tables
        .iter()
        .find(|table| table.name == "notes")
        .unwrap();
    assert_eq!(notes.kind, "table");
    assert_eq!(
        notes
            .columns
            .iter()
            .map(|column| column.name.as_str())
            .collect::<Vec<_>>(),
        vec!["id", "title", "body", "payload"]
    );
    assert_eq!(notes.rows.len(), 2);
    assert_eq!(notes.rows[0][1], "first");
    assert_eq!(notes.rows[1][2], "NULL");
    assert_eq!(notes.rows[0][3], "<BLOB 3 bytes>");

    let view = preview
        .tables
        .iter()
        .find(|table| table.name == "note_titles")
        .unwrap();
    assert_eq!(view.kind, "view");
    assert_eq!(view.rows[0], vec!["1", "first"]);

    fs::remove_dir_all(file_path.parent().unwrap()).unwrap();
}
