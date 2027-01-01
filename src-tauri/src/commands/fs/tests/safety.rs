use super::super::operations::{
    apply_batch_rename_operations, copy_files_with_cancel_and_progress,
    move_files_with_cancel_and_progress, require_confirmed_path_count, BatchRenameOperation,
};
use super::create_test_dir;
use std::fs;
use std::path::Path;

fn text(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn rename_op(dir: &Path, from: &str, to: &str) -> BatchRenameOperation {
    BatchRenameOperation {
        old_path: text(&dir.join(from)),
        new_path: text(&dir.join(to)),
    }
}

/// CI의 Linux는 대소문자를 구분하므로 실행 중에 판별한다.
fn is_case_insensitive(dir: &Path) -> bool {
    fs::write(dir.join("probe"), "").unwrap();
    let result = dir.join("PROBE").exists();
    fs::remove_file(dir.join("probe")).unwrap();
    result
}

#[test]
fn batch_rename_rejects_targets_differing_only_in_case() {
    let dir = create_test_dir("batch_case_collision");
    fs::create_dir_all(&dir).unwrap();
    if is_case_insensitive(&dir) {
        fs::write(dir.join("a1"), "one").unwrap();
        fs::write(dir.join("b1"), "two").unwrap();

        let result = apply_batch_rename_operations(vec![
            rename_op(&dir, "a1", "Same"),
            rename_op(&dir, "b1", "same"),
        ]);

        assert!(result.is_err());
        assert_eq!(fs::read_to_string(dir.join("a1")).unwrap(), "one");
        assert_eq!(fs::read_to_string(dir.join("b1")).unwrap(), "two");
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn batch_rename_changes_case_only() {
    let dir = create_test_dir("batch_case_only");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("photo"), "x").unwrap();

    apply_batch_rename_operations(vec![rename_op(&dir, "photo", "PHOTO")]).unwrap();

    let names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(names, vec!["PHOTO"]);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn batch_rename_rollback_keeps_swapped_files() {
    let dir = create_test_dir("batch_swap_rollback");
    fs::create_dir_all(&dir).unwrap();
    for name in ["a", "b", "c"] {
        fs::write(dir.join(name), name).unwrap();
    }

    let result = apply_batch_rename_operations(vec![
        rename_op(&dir, "a", "b"),
        rename_op(&dir, "b", "a"),
        rename_op(&dir, "c", "missing/c"),
    ]);

    assert!(result.is_err());
    for name in ["a", "b", "c"] {
        assert_eq!(fs::read_to_string(dir.join(name)).unwrap(), name);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn copy_keeps_permissions_and_modified_time() {
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, UNIX_EPOCH};

    let dir = create_test_dir("copy_metadata");
    fs::create_dir_all(dir.join("src/inner")).unwrap();
    fs::create_dir_all(dir.join("out")).unwrap();
    let script = dir.join("src/inner/run.sh");
    fs::write(&script, "x").unwrap();
    let old = UNIX_EPOCH + Duration::from_secs(1_000_000);
    fs::File::open(&script).unwrap().set_modified(old).unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();

    for overwrite in [false, true] {
        copy_files_with_cancel_and_progress(
            vec![text(&dir.join("src"))],
            text(&dir.join("out")),
            None,
            Some(overwrite),
            None,
            |_| {},
        )
        .await
        .unwrap();

        let copied = fs::metadata(dir.join("out/src/inner/run.sh")).unwrap();
        assert_eq!(copied.permissions().mode() & 0o777, 0o755);
        assert_eq!(copied.modified().unwrap(), old);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn overwrite_copy_replaces_link_without_touching_its_target() {
    let dir = create_test_dir("copy_over_link");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("source"), "new").unwrap();
    fs::write(dir.join("precious"), "keep").unwrap();
    std::os::unix::fs::symlink(dir.join("precious"), dir.join("link")).unwrap();

    copy_files_with_cancel_and_progress(
        vec![text(&dir.join("source"))],
        text(&dir.join("link")),
        None,
        Some(true),
        None,
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(fs::read_to_string(dir.join("precious")).unwrap(), "keep");
    assert_eq!(fs::read_to_string(dir.join("link")).unwrap(), "new");
    fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn overwrite_move_merges_folders() {
    let dir = create_test_dir("move_merge");
    fs::create_dir_all(dir.join("from/docs")).unwrap();
    fs::create_dir_all(dir.join("to/docs")).unwrap();
    fs::write(dir.join("from/docs/shared"), "new").unwrap();
    fs::write(dir.join("to/docs/shared"), "old").unwrap();
    fs::write(dir.join("to/docs/only_here"), "keep").unwrap();

    move_files_with_cancel_and_progress(
        vec![text(&dir.join("from/docs"))],
        text(&dir.join("to")),
        Some(true),
        None,
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(
        fs::read_to_string(dir.join("to/docs/shared")).unwrap(),
        "new"
    );
    assert_eq!(
        fs::read_to_string(dir.join("to/docs/only_here")).unwrap(),
        "keep"
    );
    assert!(!dir.join("from/docs").exists());
    fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn overwrite_move_and_copy_keep_same_named_sources() {
    let dir = create_test_dir("same_names");
    for folder in ["a", "b", "to", "copied"] {
        fs::create_dir_all(dir.join(folder)).unwrap();
    }
    fs::write(dir.join("a/f"), "a").unwrap();
    fs::write(dir.join("b/f"), "b").unwrap();
    let sources = vec![text(&dir.join("a/f")), text(&dir.join("b/f"))];

    let copied = copy_files_with_cancel_and_progress(
        sources.clone(),
        text(&dir.join("copied")),
        None,
        Some(true),
        None,
        |_| {},
    )
    .await;
    let moved = move_files_with_cancel_and_progress(
        sources,
        text(&dir.join("to")),
        Some(true),
        None,
        |_| {},
    )
    .await;

    assert!(copied.is_err());
    assert!(moved.is_err());
    assert_eq!(fs::read_to_string(dir.join("to/f")).unwrap(), "a");
    assert_eq!(fs::read_to_string(dir.join("b/f")).unwrap(), "b");
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn cross_volume_move_keeps_links_inside_folders() {
    let dir = create_test_dir("cross_volume_links");
    fs::create_dir_all(dir.join("source/real")).unwrap();
    fs::write(dir.join("source/real/file"), "x").unwrap();
    std::os::unix::fs::symlink("real/file", dir.join("source/file_link")).unwrap();
    std::os::unix::fs::symlink("real", dir.join("source/dir_link")).unwrap();

    super::super::operations::move_path_to_destination_with_rename(
        &dir.join("source"),
        &dir.join("target"),
        |_, _| Err(std::io::Error::from(std::io::ErrorKind::CrossesDevices)),
        None,
    )
    .unwrap();

    for (link, target) in [("file_link", "real/file"), ("dir_link", "real")] {
        assert_eq!(
            fs::read_link(dir.join("target").join(link)).unwrap(),
            Path::new(target)
        );
    }
    fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn overwrite_refuses_a_folder_that_contains_the_source() {
    let dir = create_test_dir("overwrite_ancestor");
    fs::create_dir_all(dir.join("x/x/x")).unwrap();
    fs::write(dir.join("x/x/f"), "outer").unwrap();
    fs::write(dir.join("x/x/x/f"), "inner").unwrap();
    let source = vec![text(&dir.join("x/x"))];

    let moved =
        move_files_with_cancel_and_progress(source.clone(), text(&dir), Some(true), None, |_| {})
            .await;
    let copied =
        copy_files_with_cancel_and_progress(source, text(&dir), None, Some(true), None, |_| {})
            .await;

    assert!(moved.is_err());
    assert!(copied.is_err());
    assert_eq!(fs::read_to_string(dir.join("x/x/f")).unwrap(), "outer");
    assert_eq!(fs::read_to_string(dir.join("x/x/x/f")).unwrap(), "inner");
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn overwrite_copy_does_not_write_through_destination_folder_links() {
    // 대상의 하위 폴더 링크와, 대상 폴더 자체가 링크인 경우를 모두 확인한다.
    for link_path in ["out/x/sub", "out/x"] {
        let dir = create_test_dir("copy_through_link");
        fs::create_dir_all(dir.join("src/x/sub")).unwrap();
        fs::write(dir.join("src/x/sub/a.txt"), "new").unwrap();
        let link = dir.join(link_path);
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        let outside = dir.join("outside");
        fs::create_dir_all(outside.join("sub")).unwrap();
        let precious = if link_path == "out/x" {
            outside.join("sub/a.txt")
        } else {
            outside.join("a.txt")
        };
        fs::write(&precious, "keep").unwrap();
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        let result = copy_files_with_cancel_and_progress(
            vec![text(&dir.join("src/x"))],
            text(&dir.join("out")),
            None,
            Some(true),
            None,
            |_| {},
        )
        .await;

        assert!(result.is_err(), "{link_path}: {result:?}");
        assert_eq!(
            fs::read_to_string(&precious).unwrap(),
            "keep",
            "{link_path}"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(unix)]
#[tokio::test]
async fn broken_link_at_destination_is_reported_and_kept() {
    let dir = create_test_dir("broken_link_destination");
    fs::create_dir_all(dir.join("src/x")).unwrap();
    fs::write(dir.join("src/x/a.txt"), "new").unwrap();
    fs::create_dir_all(dir.join("out")).unwrap();
    let link = dir.join("out/x");
    std::os::unix::fs::symlink(dir.join("nowhere"), &link).unwrap();
    let sources = vec![text(&dir.join("src/x"))];

    let copied = copy_files_with_cancel_and_progress(
        sources.clone(),
        text(&dir.join("out")),
        None,
        Some(false),
        None,
        |_| {},
    )
    .await;
    assert!(copied.is_err(), "{copied:?}");
    assert!(fs::symlink_metadata(&link).is_ok());

    let moved = move_files_with_cancel_and_progress(
        sources,
        text(&dir.join("out")),
        Some(false),
        None,
        |_| {},
    )
    .await;
    assert!(moved.is_err(), "{moved:?}");
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    fs::remove_dir_all(dir).unwrap();
}

/// 파일과 폴더가 엇갈린 덮어쓰기는 양쪽을 그대로 두고 실패해야 한다.
#[tokio::test]
async fn overwrite_between_a_file_and_a_folder_keeps_both_sides() {
    for is_move in [true, false] {
        for source_is_folder in [true, false] {
            let dir = create_test_dir("overwrite_kind_mismatch");
            let source = dir.join("from").join("item");
            let target = dir.join("to");
            let destination = target.join("item");
            fs::create_dir_all(dir.join("from")).unwrap();
            fs::create_dir_all(&target).unwrap();
            let (folder, plain) = if source_is_folder {
                (&source, &destination)
            } else {
                (&destination, &source)
            };
            fs::create_dir(folder).unwrap();
            fs::write(folder.join("inside"), "folder data").unwrap();
            fs::write(plain, "file data").unwrap();

            let sources = vec![text(&source)];
            let result = if is_move {
                move_files_with_cancel_and_progress(
                    sources,
                    text(&target),
                    Some(true),
                    None,
                    |_| {},
                )
                .await
            } else {
                copy_files_with_cancel_and_progress(
                    sources,
                    text(&target),
                    None,
                    Some(true),
                    None,
                    |_| {},
                )
                .await
                .map(|_| ())
            };

            let case = format!("is_move={is_move} source_is_folder={source_is_folder}");
            assert!(result.is_err(), "{case}");
            assert_eq!(
                fs::read_to_string(folder.join("inside")).unwrap(),
                "folder data",
                "{case}"
            );
            assert_eq!(fs::read_to_string(plain).unwrap(), "file data", "{case}");
            fs::remove_dir_all(dir).unwrap();
        }
    }
}

#[test]
fn permanent_delete_requires_the_confirmed_path_count() {
    for wrong in [None, Some(0), Some(1), Some(3)] {
        assert!(
            require_confirmed_path_count(true, wrong, 2).is_err(),
            "{wrong:?}"
        );
    }
    assert!(require_confirmed_path_count(true, Some(2), 2).is_ok());
    // 휴지통 이동은 확인 개수 없이 통과한다
    assert!(require_confirmed_path_count(false, None, 2).is_ok());
}

#[cfg(unix)]
#[test]
fn copy_recreates_folder_links_without_copying_their_contents() {
    use super::super::operations::copy_path_to_destination;

    let dir = create_test_dir("copy_folder_links");
    fs::create_dir_all(dir.join("outside")).unwrap();
    fs::write(dir.join("outside/keep"), "keep").unwrap();
    fs::create_dir_all(dir.join("source")).unwrap();
    std::os::unix::fs::symlink(dir.join("outside"), dir.join("source/link")).unwrap();

    // 폴더 안의 링크, 덮어쓰기로 다시 복사, 링크 자체를 고른 경우.
    for overwrite in [false, true] {
        copy_path_to_destination(&dir.join("source"), &dir.join("nested"), overwrite, None)
            .unwrap();
    }
    copy_path_to_destination(&dir.join("source/link"), &dir.join("single"), false, None).unwrap();

    for link in ["nested/link", "single"] {
        assert_eq!(fs::read_link(dir.join(link)).unwrap(), dir.join("outside"));
    }
    assert_eq!(
        fs::read_to_string(dir.join("outside/keep")).unwrap(),
        "keep"
    );
    assert_eq!(fs::read_dir(dir.join("nested")).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn folder_link_copy_replaces_only_what_overwrite_allows() {
    use super::super::operations::copy_path_to_destination;

    let dir = create_test_dir("copy_folder_link_overwrite");
    fs::create_dir_all(dir.join("real")).unwrap();
    std::os::unix::fs::symlink("real", dir.join("link")).unwrap();
    fs::write(dir.join("file"), "old").unwrap();
    fs::create_dir_all(dir.join("folder")).unwrap();
    fs::write(dir.join("folder/precious"), "precious").unwrap();

    let copy = |to: &str, overwrite: bool| {
        copy_path_to_destination(&dir.join("link"), &dir.join(to), overwrite, None)
    };

    // 덮어쓰기가 아니면 기존 항목을 그대로 둔다.
    assert!(copy("file", false).is_err());
    assert_eq!(fs::read_to_string(dir.join("file")).unwrap(), "old");
    // 실제 폴더는 덮어쓰기여도 링크로 바꾸지 않는다.
    assert!(copy("folder", true).is_err());
    assert_eq!(
        fs::read_to_string(dir.join("folder/precious")).unwrap(),
        "precious"
    );
    // 자기 자신 위로는 복사하지 않는다.
    assert!(copy("link", true).is_err());

    copy("file", true).unwrap();
    assert_eq!(fs::read_link(dir.join("file")).unwrap(), Path::new("real"));
    // 임시 링크가 남지 않는다.
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 4);
    fs::remove_dir_all(dir).unwrap();
}
