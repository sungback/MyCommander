use super::*;
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn create_test_dir(name: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("mycommander_operations_{name}_{suffix}"))
}

#[cfg(unix)]
#[tokio::test]
async fn rename_does_not_treat_a_symlink_and_its_target_as_one_entry() {
    let tmp = create_test_dir("rename_symlink_target");
    fs::create_dir_all(&tmp).unwrap();
    let target = tmp.join("b");
    let link = tmp.join("a");
    fs::write(&target, b"data").unwrap();
    std::os::unix::fs::symlink(&target, &link).unwrap();
    let as_string = |path: &PathBuf| path.to_string_lossy().into_owned();

    // 링크 -> 대상 이름, 대상 -> 링크 이름 모두 덮어쓰기이므로 거부해야 한다.
    for (from, to) in [(&link, &target), (&target, &link)] {
        let result = rename_file(as_string(from), as_string(to)).await;
        assert!(result.is_err(), "{result:?}");
        assert!(!fs::symlink_metadata(&target).unwrap().is_symlink());
        assert_eq!(fs::read(&target).unwrap(), b"data");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
    }

    let _ = fs::remove_dir_all(&tmp);
}

#[cfg(unix)]
#[tokio::test]
async fn rename_onto_a_hard_link_is_rejected_without_leaving_temp_files() {
    let tmp = create_test_dir("rename_hard_link");
    fs::create_dir_all(&tmp).unwrap();
    let first = tmp.join("a");
    let second = tmp.join("b");
    fs::write(&first, b"data").unwrap();
    fs::hard_link(&first, &second).unwrap();

    let result = rename_file(
        first.to_string_lossy().into_owned(),
        second.to_string_lossy().into_owned(),
    )
    .await;

    assert!(result.is_err(), "{result:?}");
    let mut names: Vec<_> = fs::read_dir(&tmp)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    names.sort();
    assert_eq!(names, ["a", "b"]);

    let _ = fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn create_directory_rejects_existing_names_and_creates_nested_ones() {
    let tmp = create_test_dir("create_directory");
    fs::create_dir_all(tmp.join("exists")).unwrap();
    fs::write(tmp.join("file"), b"").unwrap();

    for name in ["exists", "file"] {
        let result = create_directory(tmp.join(name).to_string_lossy().into_owned()).await;
        assert!(result.unwrap_err().contains("already exists"), "{name}");
    }
    create_directory(tmp.join("new/nested").to_string_lossy().into_owned())
        .await
        .unwrap();
    assert!(tmp.join("new/nested").is_dir());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn move_path_falls_back_when_rename_crosses_filesystems() {
    let tmp = create_test_dir("cross_filesystem_file_move");
    let source_dir = tmp.join("source");
    let target_dir = tmp.join("target");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&target_dir).unwrap();

    let source = source_dir.join("notes.txt");
    let target = target_dir.join("notes.txt");
    fs::write(&source, b"hello").unwrap();

    let result = move_path_to_destination_with_rename(
        &source,
        &target,
        |_source, _target| {
            Err(std::io::Error::new(
                ErrorKind::CrossesDevices,
                "cross-device link",
            ))
        },
        None,
    );

    assert!(result.is_ok());
    assert!(!source.exists());
    assert_eq!(fs::read(&target).unwrap(), b"hello");

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn move_path_cross_filesystem_fallback_handles_directories() {
    let tmp = create_test_dir("cross_filesystem_directory_move");
    let source = tmp.join("source");
    let target = tmp.join("target");
    fs::create_dir_all(source.join("nested")).unwrap();
    fs::write(source.join("nested").join("notes.txt"), b"hello").unwrap();

    let result = move_path_to_destination_with_rename(
        &source,
        &target,
        |_source, _target| {
            Err(std::io::Error::new(
                ErrorKind::CrossesDevices,
                "cross-device link",
            ))
        },
        None,
    );

    assert!(result.is_ok());
    assert!(!source.exists());
    assert_eq!(
        fs::read(target.join("nested").join("notes.txt")).unwrap(),
        b"hello"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn cross_filesystem_overwrite_preserves_original_target_when_source_removal_fails() {
    let tmp = create_test_dir("cross_filesystem_overwrite_source_removal_failed");
    fs::create_dir_all(&tmp).unwrap();
    let source = tmp.join("source.txt");
    let target = tmp.join("target.txt");
    fs::write(&source, b"moving file").unwrap();
    fs::write(&target, b"original target").unwrap();

    let result = move_ops::move_with_backup(&target, None, || {
        move_ops::move_path_across_filesystems(&source, &target, None, |path| {
            assert_eq!(path, source);
            assert_eq!(fs::read(&target).unwrap(), b"moving file");
            Err("source removal denied".to_string())
        })
    });

    let backups = fs::read_dir(&tmp)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path != &source && path != &target)
        .collect::<Vec<_>>();
    let backup_contents = backups.first().map(fs::read).transpose().unwrap();
    let source_contents = fs::read(source).unwrap();
    let target_contents = fs::read(target).unwrap();
    fs::remove_dir_all(tmp).unwrap();

    assert_eq!(backups.len(), 1);
    assert_eq!(
        backup_contents.as_deref(),
        Some(b"original target".as_slice())
    );
    assert_eq!(source_contents, b"moving file");
    assert_eq!(target_contents, b"moving file");
    let error = result.unwrap_err();
    assert!(error.contains("Copied to"), "{error}");
    assert!(error.contains("source removal denied"), "{error}");
    assert!(error.contains(backups[0].to_str().unwrap()), "{error}");
}

#[test]
fn overwrite_move_restores_original_target_when_copy_never_reaches_destination() {
    let tmp = create_test_dir("overwrite_move_failed_before_placement");
    fs::create_dir_all(&tmp).unwrap();
    let target = tmp.join("target.txt");
    fs::write(&target, b"original target").unwrap();

    let result = move_ops::move_with_backup(&target, None, || Err("copy failed".to_string()));

    assert_eq!(result, Err("copy failed".to_string()));
    assert_eq!(fs::read(&target).unwrap(), b"original target");
    assert_eq!(fs::read_dir(&tmp).unwrap().count(), 1);
    fs::remove_dir_all(tmp).unwrap();
}

#[cfg(unix)]
#[test]
fn cross_filesystem_move_cleans_temporary_destination_when_copy_fails() {
    let tmp = create_test_dir("cross_filesystem_move_copy_failure_cleanup");
    let source = tmp.join("source");
    let target_dir = tmp.join("target");
    let target = target_dir.join("source");
    fs::create_dir_all(&source).unwrap();
    fs::create_dir_all(&target_dir).unwrap();
    fs::write(source.join("notes.txt"), b"hello").unwrap();
    // 읽을 수 없는 파일로 복사를 실패시킨다.
    fs::write(source.join("locked"), b"secret").unwrap();
    fs::set_permissions(
        source.join("locked"),
        std::os::unix::fs::PermissionsExt::from_mode(0o000),
    )
    .unwrap();

    let result = move_path_to_destination_with_rename(
        &source,
        &target,
        |_source, _target| {
            Err(std::io::Error::new(
                ErrorKind::CrossesDevices,
                "cross-device link",
            ))
        },
        None,
    );

    assert!(result.is_err());
    assert!(source.exists());
    assert!(!target.exists());
    let temp_entries = fs::read_dir(&target_dir)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with(".__mycommander_move_")
        })
        .count();
    assert_eq!(temp_entries, 0);

    let _ = fs::remove_dir_all(&tmp);
}

#[cfg(unix)]
#[test]
fn directory_copy_cleans_new_destination_when_recursive_copy_fails() {
    let tmp = create_test_dir("directory_copy_failure_cleanup");
    let source = tmp.join("source");
    let target = tmp.join("target").join("source");
    fs::create_dir_all(source.join("real_dir")).unwrap();
    fs::write(source.join("notes.txt"), b"hello").unwrap();
    // 깨진 링크는 내용을 읽을 수 없어 복사 도중 실패한다.
    std::os::unix::fs::symlink(tmp.join("nowhere"), source.join("broken_link")).unwrap();

    let result = copy_path_to_destination(&source, &target, false, None);

    assert!(result.is_err());
    assert!(source.exists());
    assert!(!target.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn directory_copy_cleans_new_destination_when_cancelled_during_recursive_copy() {
    let tmp = create_test_dir("directory_copy_cancel_cleanup");
    let source = tmp.join("source");
    let target = tmp.join("target").join("source");
    fs::create_dir_all(&source).unwrap();
    fs::write(source.join("notes.txt"), b"hello").unwrap();
    let cancel_flag = AtomicBool::new(true);

    let result = copy_path_to_destination(&source, &target, false, Some(&cancel_flag));

    assert_eq!(result, Err("Operation cancelled.".to_string()));
    assert!(source.exists());
    assert!(!target.exists());
    assert!(cancel_flag.load(Ordering::SeqCst));

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn copy_conflicts_include_duplicate_batch_destinations() {
    let tmp = create_test_dir("copy_duplicate_destinations");
    let first_dir = tmp.join("first");
    let second_dir = tmp.join("second");
    let target = tmp.join("target");
    fs::create_dir_all(&first_dir).unwrap();
    fs::create_dir_all(&second_dir).unwrap();
    fs::create_dir_all(&target).unwrap();

    let first = first_dir.join("notes.txt");
    let second = second_dir.join("notes.txt");
    fs::write(&first, b"first").unwrap();
    fs::write(&second, b"second").unwrap();

    let result = collect_copy_conflicts(
        &[
            first.to_string_lossy().to_string(),
            second.to_string_lossy().to_string(),
        ],
        &target.to_string_lossy(),
    )
    .unwrap();

    assert_eq!(result, vec!["notes.txt"]);

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn copy_conflicts_use_directory_semantics_for_multiple_sources() {
    let tmp = create_test_dir("copy_multiple_missing_target");
    let first_dir = tmp.join("first");
    let second_dir = tmp.join("second");
    let target = tmp.join("new-target");
    fs::create_dir_all(&first_dir).unwrap();
    fs::create_dir_all(&second_dir).unwrap();

    let first = first_dir.join("notes.txt");
    let second = second_dir.join("notes.txt");
    fs::write(&first, b"first").unwrap();
    fs::write(&second, b"second").unwrap();

    let result = collect_copy_conflicts(
        &[
            first.to_string_lossy().to_string(),
            second.to_string_lossy().to_string(),
        ],
        &target.to_string_lossy(),
    )
    .unwrap();

    assert_eq!(result, vec!["notes.txt"]);
    assert!(!target.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn copy_file_rejects_existing_target_without_overwrite() {
    let tmp = create_test_dir("copy_existing_target");
    let source_dir = tmp.join("source");
    let target_dir = tmp.join("target");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&target_dir).unwrap();

    let source = source_dir.join("notes.txt");
    let target = target_dir.join("notes.txt");
    fs::write(&source, b"source").unwrap();
    fs::write(&target, b"target").unwrap();

    let runtime = tokio::runtime::Runtime::new().unwrap();
    let result = runtime.block_on(async {
        copy_files_with_cancel_and_progress(
            vec![source.to_string_lossy().to_string()],
            target.to_string_lossy().to_string(),
            None,
            None,
            None,
            |_| {},
        )
        .await
    });

    assert!(result.is_err());
    assert_eq!(fs::read(&source).unwrap(), b"source");
    assert_eq!(fs::read(&target).unwrap(), b"target");

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn copy_file_overwrites_existing_target_when_explicit() {
    let tmp = create_test_dir("copy_existing_target_with_overwrite");
    let source_dir = tmp.join("source");
    let target_dir = tmp.join("target");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&target_dir).unwrap();

    let source = source_dir.join("notes.txt");
    let target = target_dir.join("notes.txt");
    fs::write(&source, b"source").unwrap();
    fs::write(&target, b"target").unwrap();

    let runtime = tokio::runtime::Runtime::new().unwrap();
    let result = runtime.block_on(async {
        copy_files_with_cancel_and_progress(
            vec![source.to_string_lossy().to_string()],
            target.to_string_lossy().to_string(),
            None,
            Some(true),
            None,
            |_| {},
        )
        .await
    });

    assert!(result.is_ok());
    assert_eq!(fs::read(&source).unwrap(), b"source");
    assert_eq!(fs::read(&target).unwrap(), b"source");

    let _ = fs::remove_dir_all(&tmp);
}
