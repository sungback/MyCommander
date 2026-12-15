use super::*;
use std::sync::atomic::AtomicUsize;

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "mycommander-duplicates-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn options() -> ScanOptions {
    ScanOptions {
        min_size_bytes: 1,
        include_hidden: false,
    }
}

fn scan(root: &Path, options: ScanOptions) -> DuplicateScanResult {
    find_duplicates_blocking(
        root,
        options,
        &AtomicBool::new(false),
        &mut ProgressReporter::new(None, String::new()),
    )
    .unwrap()
}

fn write_file(dir: &Path, name: &str, content: &[u8]) -> PathBuf {
    let path = dir.join(name);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, content).unwrap();
    path
}

fn names(group: &DuplicateGroup) -> Vec<&str> {
    group.files.iter().map(|file| file.name.as_str()).collect()
}

#[test]
fn groups_identical_small_files_and_ignores_same_size_with_different_content() {
    let dir = temp_dir();
    write_file(&dir, "a.txt", b"hello world");
    write_file(&dir, "sub/b.txt", b"hello world");
    write_file(&dir, "c.txt", b"hello_world");
    write_file(&dir, "unique.txt", b"only one");

    let result = scan(&dir, options());

    assert_eq!(result.groups.len(), 1);
    assert_eq!(names(&result.groups[0]), vec!["a.txt", "b.txt"]);
    assert_eq!(result.groups[0].size, 11);
    assert_eq!(result.wasted_bytes, 11);
    assert_eq!(result.scanned_files, 4);
    assert_eq!(result.skipped_count, 0);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn separates_large_files_that_share_the_same_prefix() {
    let dir = temp_dir();
    let size = (PREFIX_BYTES as usize) * 3;
    let mut first = vec![7u8; size];
    let second = first.clone();
    let mut third = first.clone();
    // 앞 64KB는 같고 뒤쪽 한 바이트만 다르다.
    third[size - 1] = 9;
    first[0] = 7;
    write_file(&dir, "one.bin", &first);
    write_file(&dir, "two.bin", &second);
    write_file(&dir, "three.bin", &third);

    let result = scan(&dir, options());

    assert_eq!(result.groups.len(), 1);
    assert_eq!(names(&result.groups[0]), vec!["one.bin", "two.bin"]);
    assert_eq!(result.wasted_bytes, size as u64);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn skips_empty_files_and_files_below_minimum_size() {
    let dir = temp_dir();
    write_file(&dir, "e1", b"");
    write_file(&dir, "e2", b"");
    write_file(&dir, "s1", b"tiny");
    write_file(&dir, "s2", b"tiny");

    let strict = ScanOptions {
        min_size_bytes: 1024,
        include_hidden: false,
    };
    assert!(scan(&dir, strict).groups.is_empty());
    // 최소 크기를 낮춰도 빈 파일은 중복으로 보지 않는다.
    let result = scan(&dir, options());
    assert_eq!(result.groups.len(), 1);
    assert_eq!(names(&result.groups[0]), vec!["s1", "s2"]);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn hidden_entries_are_excluded_unless_requested() {
    let dir = temp_dir();
    write_file(&dir, "visible.txt", b"same content");
    write_file(&dir, ".hidden.txt", b"same content");
    write_file(&dir, ".git/object", b"same content");

    assert!(scan(&dir, options()).groups.is_empty());

    let with_hidden = scan(
        &dir,
        ScanOptions {
            min_size_bytes: 1,
            include_hidden: true,
        },
    );
    assert_eq!(with_hidden.groups.len(), 1);
    assert_eq!(with_hidden.groups[0].files.len(), 3);
    std::fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn ignores_symlinks_and_hard_links() {
    let dir = temp_dir();
    let original = write_file(&dir, "original.txt", b"linked content");
    std::os::unix::fs::symlink(&original, dir.join("symlink.txt")).unwrap();
    std::fs::hard_link(&original, dir.join("hardlink.txt")).unwrap();

    // 심볼릭 링크와 하드링크는 같은 데이터를 가리킬 뿐 지워도 용량이 늘지 않으므로 중복이 아니다.
    let result = scan(&dir, options());

    assert!(result.groups.is_empty());
    assert_eq!(result.scanned_files, 1);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn orders_groups_by_wasted_bytes() {
    let dir = temp_dir();
    write_file(&dir, "small1", b"abc");
    write_file(&dir, "small2", b"abc");
    write_file(&dir, "big1", &[1u8; 500]);
    write_file(&dir, "big2", &[1u8; 500]);
    write_file(&dir, "big3", &[1u8; 500]);

    let result = scan(&dir, options());

    assert_eq!(result.groups.len(), 2);
    assert_eq!(result.groups[0].size, 500);
    assert_eq!(result.groups[1].size, 3);
    assert_eq!(result.wasted_bytes, 1000 + 3);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn cancel_stops_the_scan() {
    let dir = temp_dir();
    write_file(&dir, "a", b"data");
    write_file(&dir, "b", b"data");

    let outcome = find_duplicates_blocking(
        &dir,
        options(),
        &AtomicBool::new(true),
        &mut ProgressReporter::new(None, String::new()),
    );

    assert_eq!(outcome.unwrap_err(), CHECKSUM_CANCELLED);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn provider_directories_are_detected() {
    assert!(is_provider_dir(Path::new(
        "/Users/me/Library/CloudStorage/GoogleDrive-x/docs"
    )));
    assert!(is_provider_dir(Path::new(
        "/Users/me/Library/Mobile Documents/com~apple~CloudDocs"
    )));
    assert!(!is_provider_dir(Path::new("/Users/me/Documents")));
}
