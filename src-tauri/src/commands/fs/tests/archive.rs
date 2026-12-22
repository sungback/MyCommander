use super::super::archive::{
    decode_zip_entry_name, extract_selected_zip_entries, extract_zip_archive,
    extract_zip_entries_native, flatten_matching_archive_root_dir, get_hidden_temp_archive_path,
    get_unique_archive_path, get_unique_archive_path_named, get_unique_extraction_dir,
    preview_zip_archive_sync, safe_enclosed_path, validate_zip_source_directory, ZipEntrySelection,
};
use super::create_test_dir;
use std::fs;
use std::path::Path;

fn create_test_zip_archive(archive_path: &Path, files: &[(&str, &[u8])], dirs: &[&str]) {
    use std::io::Write;
    if let Some(parent) = archive_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let file = fs::File::create(archive_path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();

    for dir in dirs {
        zip.add_directory(*dir, options).unwrap();
    }
    for (name, content) in files {
        zip.start_file(*name, options).unwrap();
        zip.write_all(content).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn unique_extraction_dir_base_name() {
    let tmp = std::env::temp_dir().join("test_extract_unique");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();

    let archive = tmp.join("data.zip");
    fs::write(&archive, b"").unwrap();

    let result = get_unique_extraction_dir(&archive).unwrap();
    assert_eq!(result, tmp.join("data"));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_extraction_dir_increments_suffix() {
    let tmp = std::env::temp_dir().join("test_extract_suffix");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();

    let archive = tmp.join("data.zip");
    fs::write(&archive, b"").unwrap();
    fs::create_dir_all(tmp.join("data")).unwrap();

    let result = get_unique_extraction_dir(&archive).unwrap();
    assert_eq!(result, tmp.join("data 2"));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_extraction_dir_handles_unicode_and_spaces() {
    let tmp = create_test_dir("extract_unicode_space");
    let parent = tmp.join("내 드라이브").join("_aaa");
    fs::create_dir_all(&parent).unwrap();

    let archive = parent.join("watchcat.zip");
    fs::write(&archive, b"").unwrap();

    let result = get_unique_extraction_dir(&archive).unwrap();
    assert_eq!(result, parent.join("watchcat"));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_archive_path_base_name() {
    let tmp = std::env::temp_dir().join("test_archive_unique");
    let source = tmp.join("data");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&source).unwrap();

    let result = get_unique_archive_path(&source).unwrap();
    assert_eq!(result, tmp.join("data.zip"));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_archive_path_increments_suffix() {
    let tmp = std::env::temp_dir().join("test_archive_suffix");
    let source = tmp.join("data");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&source).unwrap();
    fs::write(tmp.join("data.zip"), b"").unwrap();

    let result = get_unique_archive_path(&source).unwrap();
    assert_eq!(result, tmp.join("data 2.zip"));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn flattens_single_top_level_directory_matching_archive_name() {
    let tmp = create_test_dir("flatten_archive_root");
    let extraction_dir = tmp.join("abc");
    let nested_root = extraction_dir.join("abc");
    let nested_child = nested_root.join("notes.txt");

    fs::create_dir_all(&nested_root).unwrap();
    fs::write(&nested_child, b"hello").unwrap();

    flatten_matching_archive_root_dir(&extraction_dir, Path::new("abc.zip")).unwrap();

    assert!(extraction_dir.join("notes.txt").exists());
    assert!(!nested_root.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn keeps_single_top_level_directory_when_name_differs_from_archive() {
    let tmp = create_test_dir("keep_archive_root");
    let extraction_dir = tmp.join("abc");
    let nested_root = extraction_dir.join("other");
    let nested_child = nested_root.join("notes.txt");

    fs::create_dir_all(&nested_root).unwrap();
    fs::write(&nested_child, b"hello").unwrap();

    flatten_matching_archive_root_dir(&extraction_dir, Path::new("abc.zip")).unwrap();

    assert!(nested_child.exists());
    assert!(!extraction_dir.join("notes.txt").exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn keeps_nested_directory_when_it_has_same_name_as_top_level_directory() {
    let tmp = create_test_dir("keep_same_name_nested_root");
    let extraction_dir = tmp.join("abc");
    let nested_child = extraction_dir.join("abc").join("abc").join("notes.txt");

    fs::create_dir_all(nested_child.parent().unwrap()).unwrap();
    fs::write(&nested_child, b"hello").unwrap();

    flatten_matching_archive_root_dir(&extraction_dir, Path::new("abc.zip")).unwrap();

    assert!(nested_child.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn create_zip_archive_rejects_non_directory() {
    let tmp = std::env::temp_dir().join("test_create_zip_file.txt");
    let _ = fs::remove_file(&tmp);
    fs::write(&tmp, b"hello").unwrap();

    let result = validate_zip_source_directory(tmp.to_str().unwrap());
    assert!(result.is_err());

    let _ = fs::remove_file(&tmp);
}

#[test]
fn extract_zip_archive_rejects_nonexistent_path() {
    let result = extract_zip_archive("/nonexistent/path/that/does/not/exist.zip");
    assert!(result.is_err());
}

#[test]
fn extract_zip_archive_rejects_non_zip_extension() {
    let tmp = create_test_dir("extract_non_zip");
    fs::create_dir_all(&tmp).unwrap();
    let file = tmp.join("notes.txt");
    fs::write(&file, b"hello").unwrap();

    let result = extract_zip_archive(file.to_str().unwrap());
    assert!(result.is_err());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_zip_archive_extracts_contents() {
    let tmp = create_test_dir("extract_zip_contents");
    let archive = tmp.join("source.zip");
    create_test_zip_archive(&archive, &[("source/hello.txt", b"world")], &["source"]);

    let result = extract_zip_archive(archive.to_str().unwrap());
    assert!(result.is_ok(), "extract failed: {:?}", result);

    let extraction_dir = std::path::PathBuf::from(result.unwrap());
    assert!(extraction_dir.exists());
    assert!(extraction_dir.join("hello.txt").exists());
    assert_eq!(
        fs::read(extraction_dir.join("hello.txt")).unwrap(),
        b"world"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn validate_zip_source_directory_rejects_nonexistent_path() {
    let result = validate_zip_source_directory("/nonexistent/path/does/not/exist");
    assert!(result.is_err());
}

#[test]
fn unique_archive_path_named_base_name() {
    let tmp = create_test_dir("archive_named_base");
    let result = get_unique_archive_path_named(&tmp, "backup").unwrap();
    assert_eq!(result, tmp.join("backup.zip"));
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_archive_path_named_increments_when_exists() {
    let tmp = create_test_dir("archive_named_suffix");
    fs::create_dir_all(&tmp).unwrap();
    fs::write(tmp.join("backup.zip"), b"").unwrap();
    let result = get_unique_archive_path_named(&tmp, "backup").unwrap();
    assert_eq!(result, tmp.join("backup 2.zip"));
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn unique_archive_path_named_uses_archive_when_stem_is_empty() {
    let tmp = create_test_dir("archive_named_empty_stem");
    // get_unique_archive_path_named은 빈 stem을 호출자가 처리하므로
    // stem을 "Archive"로 전달하는 동작을 검증한다
    let result = get_unique_archive_path_named(&tmp, "Archive").unwrap();
    assert_eq!(result, tmp.join("Archive.zip"));
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn hidden_temp_archive_path_adds_partial_suffix() {
    let tmp = create_test_dir("hidden_temp_archive");
    let archive = tmp.join("data.zip");
    let result = get_hidden_temp_archive_path(&archive).unwrap();
    assert_eq!(result, tmp.join(".data.zip.partial"));
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn hidden_temp_archive_path_increments_when_partial_exists() {
    let tmp = create_test_dir("hidden_temp_archive_suffix");
    fs::create_dir_all(&tmp).unwrap();
    let archive = tmp.join("data.zip");
    fs::write(tmp.join(".data.zip.partial"), b"").unwrap();
    let result = get_hidden_temp_archive_path(&archive).unwrap();
    assert_eq!(result, tmp.join(".data.zip.partial.2"));
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn preview_zip_archive_sync_reads_zip_metadata_and_entries() {
    let tmp = create_test_dir("preview_zip_test");
    let archive = tmp.join("test.zip");
    create_test_zip_archive(
        &archive,
        &[
            ("document.txt", b"Hello Zip World!"),
            ("subfolder/data.json", b"{\"key\":\"value\"}"),
        ],
        &["subfolder"],
    );

    let preview = preview_zip_archive_sync(archive.to_str().unwrap()).unwrap();
    assert_eq!(preview.file_name, "test.zip");
    assert!(preview.file_size > 0);
    assert_eq!(preview.total_files, 2);
    assert!(preview.total_dirs >= 1);
    assert_eq!(preview.total_uncompressed_size, 16 + 15);

    let doc_entry = preview
        .entries
        .iter()
        .find(|e| e.name == "document.txt")
        .expect("document.txt entry must exist");
    assert!(!doc_entry.is_dir);
    assert_eq!(doc_entry.size, 16);

    let json_entry = preview
        .entries
        .iter()
        .find(|e| e.name == "data.json")
        .expect("data.json entry must exist");
    assert!(!json_entry.is_dir);
    assert_eq!(json_entry.size, 15);

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_zip_entries_native_extracts_nested_and_unicode_files() {
    let tmp = create_test_dir("native_extract_test");
    let archive = tmp.join("lecture-data-analysis.zip");
    create_test_zip_archive(
        &archive,
        &[
            ("data/분석_1004.txt", "강의 데이터 분석 결과".as_bytes()),
            ("notes with space.txt", b"sample content"),
        ],
        &["data", "empty_folder"],
    );

    let target_dir = tmp.join("extracted");
    fs::create_dir_all(&target_dir).unwrap();

    let result = extract_zip_entries_native(&archive, &target_dir);
    assert!(result.is_ok(), "native extract failed: {:?}", result);

    assert!(target_dir.join("data/분석_1004.txt").exists());
    assert_eq!(
        fs::read(target_dir.join("data/분석_1004.txt")).unwrap(),
        "강의 데이터 분석 결과".as_bytes()
    );
    assert!(target_dir.join("notes with space.txt").exists());
    assert_eq!(
        fs::read(target_dir.join("notes with space.txt")).unwrap(),
        b"sample content"
    );
    assert!(target_dir.join("empty_folder").is_dir());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_zip_entries_native_rejects_zip_slip() {
    let tmp = create_test_dir("native_zip_slip_test");
    let archive = tmp.join("malicious.zip");
    create_test_zip_archive(&archive, &[("../escape.txt", b"malicious payload")], &[]);

    let target_dir = tmp.join("extracted");
    fs::create_dir_all(&target_dir).unwrap();

    let result = extract_zip_entries_native(&archive, &target_dir);
    assert!(result.is_err(), "should reject zip slip entry");
    assert!(
        result.unwrap_err().contains("unsafe path entry"),
        "error message should mention unsafe path"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn preview_zip_archive_sync_rejects_non_zip_or_missing_file() {
    let result = preview_zip_archive_sync("/nonexistent/file.zip");
    assert!(result.is_err());

    let tmp = create_test_dir("preview_not_zip");
    fs::create_dir_all(&tmp).unwrap();
    let invalid_file = tmp.join("not_zip.zip");
    fs::write(&invalid_file, b"This is not a zip file").unwrap();

    let result = preview_zip_archive_sync(invalid_file.to_str().unwrap());
    assert!(result.is_err());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn test_decode_zip_entry_name_utf8_and_cp949() {
    // 1. Valid UTF-8 byte sequence for "01-강의-데이터.txt"
    let utf8_bytes = "01-강의-데이터.txt".as_bytes();
    assert_eq!(
        decode_zip_entry_name(utf8_bytes, "fallback"),
        "01-강의-데이터.txt"
    );

    // 2. CP949 / EUC-KR bytes for "01-강의-데이터.txt"
    let cp949_bytes: &[u8] = &[
        0x30, 0x31, 0x2d, 0xb0, 0xad, 0xc0, 0xc7, 0x2d, 0xb5, 0xa5, 0xc0, 0xcc, 0xc5, 0xcd, 0x2e,
        0x74, 0x78, 0x74,
    ];
    assert_eq!(
        decode_zip_entry_name(cp949_bytes, "fallback"),
        "01-강의-데이터.txt"
    );

    // 3. Fallback when invalid bytes
    let invalid_bytes: &[u8] = &[0xff, 0xff];
    assert_eq!(
        decode_zip_entry_name(invalid_bytes, "fallback_name.txt"),
        "fallback_name.txt"
    );
}

#[test]
fn test_safe_enclosed_path_validation() {
    use std::path::PathBuf;

    // Normal paths
    assert_eq!(
        safe_enclosed_path("data/강의_1004.txt"),
        Some(PathBuf::from("data").join("강의_1004.txt"))
    );
    assert_eq!(
        safe_enclosed_path("data\\강의_1004.txt"),
        Some(PathBuf::from("data").join("강의_1004.txt"))
    );

    // Directory paths
    assert_eq!(safe_enclosed_path("data/"), Some(PathBuf::from("data")));

    // Unsafe Zip Slip paths
    assert_eq!(safe_enclosed_path("../escape.txt"), None);
    assert_eq!(safe_enclosed_path("data/../../escape.txt"), None);
    assert_eq!(safe_enclosed_path("/absolute/path.txt"), None);
    assert_eq!(safe_enclosed_path(""), None);
    assert_eq!(safe_enclosed_path("."), None);
    assert_eq!(safe_enclosed_path("null\0byte.txt"), None);
}

// 미리보기 목록에서 이름으로 순번을 찾아 선택 목록을 만든다.
fn select_entries(archive: &Path, names: &[&str]) -> Vec<ZipEntrySelection> {
    let preview = preview_zip_archive_sync(archive.to_str().unwrap()).unwrap();
    names
        .iter()
        .map(|name| ZipEntrySelection {
            index: preview
                .entries
                .iter()
                .position(|e| e.path == *name)
                .unwrap(),
            path: (*name).to_string(),
        })
        .collect()
}

fn extract_selected(
    archive: &Path,
    target: &Path,
    entries: &[ZipEntrySelection],
) -> Result<String, String> {
    extract_selected_zip_entries(archive.to_str().unwrap(), target.to_str().unwrap(), entries)
}

#[test]
fn extract_selected_writes_only_chosen_entries_into_new_folder() {
    let tmp = create_test_dir("extract_selected_basic");
    let archive = tmp.join("lecture.zip");
    create_test_zip_archive(
        &archive,
        &[
            ("data/분석.txt", b"a"),
            ("data/skip.txt", b"b"),
            ("top.txt", b"c"),
        ],
        &["empty"],
    );
    let target = tmp.join("out");
    fs::create_dir_all(target.join("lecture")).unwrap();
    fs::write(target.join("lecture/keep.txt"), b"keep").unwrap();

    let entries = select_entries(&archive, &["data/분석.txt", "empty/"]);
    let result = extract_selected(&archive, &target, &entries).unwrap();

    let output = target.join("lecture 2");
    assert_eq!(Path::new(&result), output);
    assert_eq!(fs::read(output.join("data/분석.txt")).unwrap(), b"a");
    assert!(output.join("empty").is_dir());
    assert!(!output.join("data/skip.txt").exists());
    assert!(!output.join("top.txt").exists());
    assert_eq!(fs::read(target.join("lecture/keep.txt")).unwrap(), b"keep");

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_selected_rejects_bad_selection_without_creating_folder() {
    let tmp = create_test_dir("extract_selected_reject");
    let archive = tmp.join("data.zip");
    create_test_zip_archive(&archive, &[("a.txt", b"a")], &[]);
    let selection = |index: usize, path: &str| ZipEntrySelection {
        index,
        path: path.to_string(),
    };

    assert!(extract_selected(&archive, &tmp, &[]).is_err());
    assert!(extract_selected(&archive, &tmp, &[selection(5, "a.txt")]).is_err());
    assert!(extract_selected(&archive, &tmp, &[selection(0, "b.txt")]).is_err());
    assert!(!tmp.join("data").exists());

    let unsafe_archive = tmp.join("bad.zip");
    create_test_zip_archive(
        &unsafe_archive,
        &[("ok.txt", b"a"), ("../x.txt", b"b")],
        &[],
    );
    let error = extract_selected(&unsafe_archive, &tmp, &[selection(0, "ok.txt")]).unwrap_err();
    assert!(error.contains("unsafe path entry"));
    assert!(!tmp.join("bad").exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_selected_rejects_symlink_entry() {
    let tmp = create_test_dir("extract_selected_link");
    fs::create_dir_all(&tmp).unwrap();
    let archive = tmp.join("links.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
    zip.add_symlink(
        "link",
        "/etc/hosts",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.finish().unwrap();

    let entries = select_entries(&archive, &["link"]);
    let error = extract_selected(&archive, &tmp, &entries).unwrap_err();

    assert!(error.contains("Symbolic links"));
    assert!(!tmp.join("links").exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn extract_selected_removes_new_folder_when_names_collide() {
    let tmp = create_test_dir("extract_selected_collide");
    let archive = tmp.join("dup.zip");
    // "./a.txt"와 "a.txt"는 이름은 달라도 같은 파일 경로가 된다.
    create_test_zip_archive(&archive, &[("a.txt", b"1"), ("./a.txt", b"2")], &[]);

    let entries = select_entries(&archive, &["a.txt", "./a.txt"]);
    assert!(extract_selected(&archive, &tmp, &entries).is_err());
    assert!(!tmp.join("dup").exists());
    assert!(archive.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[cfg(target_os = "macos")]
#[test]
fn extract_selected_keeps_quarantine_attribute() {
    use std::process::Command;
    let tmp = create_test_dir("extract_selected_quarantine");
    let archive = tmp.join("downloaded.zip");
    create_test_zip_archive(&archive, &[("dir/a.sh", b"a")], &[]);
    let value = "0081;00000000;Safari;";
    let marked = Command::new("/usr/bin/xattr")
        .args(["-w", "com.apple.quarantine", value])
        .arg(&archive)
        .status()
        .unwrap();
    assert!(marked.success());

    let entries = select_entries(&archive, &["dir/a.sh"]);
    let output = extract_selected(&archive, &tmp, &entries).unwrap();

    let read = Command::new("/usr/bin/xattr")
        .args(["-p", "com.apple.quarantine"])
        .arg(Path::new(&output).join("dir/a.sh"))
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&read.stdout).trim_end(), value);

    let _ = fs::remove_dir_all(&tmp);
}
