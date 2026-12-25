use super::*;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(1);

fn unique_temp_dir(prefix: &str) -> PathBuf {
    let id = NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "mycommander-sync-tests-{prefix}-{}-{id}",
        std::process::id()
    ));
    if dir.exists() {
        let _ = fs::remove_dir_all(&dir);
    }
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[tokio::test]
async fn sync_copy_preserves_files_that_changed_after_comparison() {
    let left = unique_temp_dir("stale-left");
    let right = unique_temp_dir("stale-right");

    for name in [
        "unchanged",
        "source-edited",
        "target-edited",
        "target-removed",
        "target-is-dir",
    ] {
        fs::write(left.join(name), b"source").unwrap();
        fs::write(right.join(name), b"target before comparison").unwrap();
    }

    let items = compare_directories(
        left.to_string_lossy().into_owned(),
        right.to_string_lossy().into_owned(),
        false,
    )
    .await
    .unwrap()
    .items;
    fs::write(left.join("source-edited"), b"source after comparison").unwrap();
    let edited_target = right.join("target-edited");
    fs::write(&edited_target, b"target after comparison!").unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(edited_target)
        .unwrap()
        .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))
        .unwrap();
    fs::remove_file(right.join("target-removed")).unwrap();
    let new_dir = right.join("target-is-dir");
    fs::remove_file(&new_dir).unwrap();
    fs::create_dir(&new_dir).unwrap();
    fs::write(new_dir.join("target-is-dir"), b"keep existing child").unwrap();

    assert_eq!(items.len(), 5);
    for item in items {
        let result = copy_sync_file(
            item.left_path.unwrap(),
            item.right_path.unwrap(),
            item.left_revision.unwrap(),
            item.right_revision.unwrap(),
        )
        .await;
        if item.rel_path == "unchanged" {
            result.unwrap();
        } else {
            assert_eq!(
                result,
                Err(STALE_SYNC_FILE.to_string()),
                "{}",
                item.rel_path
            );
        }
    }
    assert_eq!(fs::read(right.join("unchanged")).unwrap(), b"source");
    assert_eq!(
        fs::read(right.join("source-edited")).unwrap(),
        b"target before comparison"
    );
    assert_eq!(
        fs::read(right.join("target-edited")).unwrap(),
        b"target after comparison!"
    );
    assert!(!right.join("target-removed").exists());
    assert_eq!(
        fs::read(new_dir.join("target-is-dir")).unwrap(),
        b"keep existing child"
    );
    fs::remove_dir_all(left).unwrap();
    fs::remove_dir_all(right).unwrap();
}

#[test]
fn compare_directories_skips_shared_directory_metadata_noise() {
    let left = unique_temp_dir("left");
    let right = unique_temp_dir("right");

    fs::create_dir_all(left.join("docs")).expect("create left docs");
    fs::create_dir_all(right.join("docs")).expect("create right docs");
    fs::write(left.join("docs/report.md"), "left").expect("write left file");
    fs::write(right.join("docs/report.md"), "right").expect("write right file");

    let runtime = tokio::runtime::Runtime::new().expect("create runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare directories")
        .items;

    assert!(
        items.iter().all(|item| item.rel_path != "docs"),
        "shared directories should not appear as actionable sync rows: {:?}",
        items
            .iter()
            .map(|item| item.rel_path.clone())
            .collect::<Vec<_>>()
    );
    assert!(
        items
            .iter()
            .any(|item| normalize_relative_path(&item.rel_path) == "docs/report.md"),
        "changed nested files should still be reported"
    );

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}

// Windows는 http://tauri.localhost, 그 외 플랫폼은 tauri://localhost가 앱의 로컬 출처다.
fn local_ipc_origin() -> &'static str {
    if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    }
}

#[test]
fn compare_directories_accepts_snake_case_invoke_args() {
    let left = unique_temp_dir("invoke-left");
    let right = unique_temp_dir("invoke-right");

    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![compare_directories])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("build test app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("build test webview");

    let response = tauri::test::get_ipc_response(
        &webview,
        tauri::webview::InvokeRequest {
            cmd: "compare_directories".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            // 앱 자체 화면의 IPC 출처. tauri 2.12부터는 로컬 URL이 아니면 원격으로 보고 ACL이 거부한다.
            url: local_ipc_origin().parse().expect("parse invoke url"),
            body: tauri::ipc::InvokeBody::from(serde_json::json!({
                "left": left.to_string_lossy().to_string(),
                "right": right.to_string_lossy().to_string(),
                "show_hidden": false,
            })),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        },
    );

    assert!(
        response.is_ok(),
        "snake_case invoke payload should be accepted: {response:?}"
    );

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}

#[test]
fn copy_sync_file_ipc_checks_revisions_before_overwriting() {
    let root = unique_temp_dir("invoke-sync-copy");
    let source = root.join("source.txt");
    let target = root.join("target.txt");
    fs::write(&source, b"source").unwrap();
    fs::write(&target, b"before comparison").unwrap();
    let revision = |path| {
        let (metadata, link) = sync_metadata(path).unwrap();
        file_revision(&metadata, link.as_ref()).unwrap()
    };
    let previous_target_revision = revision(&target);
    fs::write(&target, b"changed after comparison").unwrap();

    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![copy_sync_file])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("build test app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("build test webview");
    let invoke = |target_revision| {
        tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "copy_sync_file".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: local_ipc_origin().parse().expect("parse invoke url"),
                body: tauri::ipc::InvokeBody::from(serde_json::json!({
                    "source_path": source.to_string_lossy(),
                    "target_path": target.to_string_lossy(),
                    "source_revision": revision(&source),
                    "target_revision": target_revision,
                })),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
    };

    let error = invoke(previous_target_revision).unwrap_err();
    assert_eq!(error, serde_json::json!(STALE_SYNC_FILE));
    assert_eq!(fs::read(&target).unwrap(), b"changed after comparison");

    invoke(revision(&target)).expect("copy after confirming the latest revision");
    assert_eq!(fs::read(&target).unwrap(), b"source");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn compare_directories_hides_hidden_entries_and_descendants_by_default() {
    let left = unique_temp_dir("hidden-left");
    let right = unique_temp_dir("hidden-right");

    fs::create_dir_all(left.join(".claude/worktrees")).expect("create hidden left dir");
    fs::write(left.join(".claude/settings.local.json"), "{}").expect("write hidden config");
    fs::write(left.join(".claude/worktrees/trace.txt"), "secret").expect("write hidden child");
    fs::write(left.join(".DS_Store"), "mac").expect("write ds_store");
    fs::write(left.join("visible.txt"), "visible").expect("write visible file");

    let runtime = tokio::runtime::Runtime::new().expect("create runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare directories")
        .items;

    let rel_paths = items
        .iter()
        .map(|item| item.rel_path.clone())
        .collect::<Vec<_>>();
    assert_eq!(rel_paths, vec!["visible.txt"]);

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}

#[test]
fn compare_directories_collapses_descendants_under_one_sided_directory() {
    let left = unique_temp_dir("collapse-left");
    let right = unique_temp_dir("collapse-right");

    fs::create_dir_all(left.join("docs/nested")).expect("create left docs tree");
    fs::write(left.join("docs/report.md"), "left").expect("write left file");
    fs::write(left.join("docs/nested/a.txt"), "nested").expect("write nested file");

    let runtime = tokio::runtime::Runtime::new().expect("create runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare directories")
        .items;

    let rel_paths = items
        .iter()
        .map(|item| item.rel_path.clone())
        .collect::<Vec<_>>();
    assert_eq!(rel_paths, vec!["docs"]);

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}

#[test]
fn compare_directories_reports_left_only_file() {
    let left = unique_temp_dir("left_only_l");
    let right = unique_temp_dir("left_only_r");
    fs::write(left.join("only_left.txt"), "left").expect("write");

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare")
        .items;

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].rel_path, "only_left.txt");
    assert_eq!(items[0].status, SyncStatus::LeftOnly);

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[test]
fn compare_directories_reports_right_only_file() {
    let left = unique_temp_dir("right_only_l");
    let right = unique_temp_dir("right_only_r");
    fs::write(right.join("only_right.txt"), "right").expect("write");

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare")
        .items;

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].rel_path, "only_right.txt");
    assert_eq!(items[0].status, SyncStatus::RightOnly);

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[test]
fn compare_directories_reports_left_newer() {
    let left = unique_temp_dir("left_newer_l");
    let right = unique_temp_dir("left_newer_r");

    fs::write(right.join("shared.txt"), "old").expect("write right first");
    std::thread::sleep(std::time::Duration::from_millis(50));
    fs::write(left.join("shared.txt"), "new").expect("write left second");

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare")
        .items;

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].rel_path, "shared.txt");
    assert_eq!(items[0].status, SyncStatus::LeftNewer);

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[test]
fn compare_directories_reports_different_when_modified_time_matches_but_size_differs() {
    let left = unique_temp_dir("same_mtime_l");
    let right = unique_temp_dir("same_mtime_r");
    let modified = UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);

    for (path, content) in [
        (left.join("bigger_left.txt"), "longer content"),
        (right.join("bigger_left.txt"), "short"),
        (left.join("bigger_right.txt"), "short"),
        (right.join("bigger_right.txt"), "longer content"),
    ] {
        fs::write(&path, content).expect("write file");
        fs::File::options()
            .write(true)
            .open(&path)
            .and_then(|file| file.set_modified(modified))
            .expect("set modified time");
    }

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare")
        .items;

    assert_eq!(items.len(), 2);
    assert!(items
        .iter()
        .all(|item| item.status == SyncStatus::Different));

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[test]
fn compare_directories_reports_file_and_folder_with_same_path_as_different() {
    let left = unique_temp_dir("kind_mismatch_l");
    let right = unique_temp_dir("kind_mismatch_r");

    fs::write(left.join("left_file"), "data").expect("write left file");
    fs::create_dir_all(right.join("left_file")).expect("create right folder");
    std::thread::sleep(std::time::Duration::from_millis(50));
    fs::create_dir_all(left.join("left_folder")).expect("create left folder");
    fs::write(right.join("left_folder"), "data").expect("write right file");

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let items = runtime
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
        .expect("compare")
        .items;

    assert_eq!(items.len(), 2);
    assert!(items
        .iter()
        .all(|item| item.status == SyncStatus::Different));

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

fn compare(left: &std::path::Path, right: &std::path::Path) -> Result<CompareResult, String> {
    tokio::runtime::Runtime::new()
        .expect("runtime")
        .block_on(compare_directories(
            left.to_string_lossy().to_string(),
            right.to_string_lossy().to_string(),
            false,
        ))
}

#[cfg(unix)]
#[test]
fn compare_directories_skips_broken_symlink_and_its_counterpart() {
    let left = unique_temp_dir("broken_link_l");
    let right = unique_temp_dir("broken_link_r");
    fs::write(left.join("ok.txt"), "ok").expect("write");
    fs::write(left.join("data"), "left").expect("write");
    std::os::unix::fs::symlink(left.join("missing"), right.join("data")).expect("symlink");
    std::os::unix::fs::symlink(left.join("missing"), left.join(".hidden_link")).expect("symlink");

    let result = compare(&left, &right).expect("compare");

    let items: Vec<&str> = result.items.iter().map(|i| i.rel_path.as_str()).collect();
    assert_eq!(items, vec!["ok.txt"]);
    assert_eq!(result.skipped.len(), 1);
    assert_eq!(result.skipped[0].side, SyncSide::Right);
    assert_eq!(result.skipped[0].rel_path, "data");

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[cfg(unix)]
#[test]
fn compare_directories_skips_unreadable_folder_on_both_sides() {
    use std::os::unix::fs::PermissionsExt;

    let left = unique_temp_dir("locked_l");
    let right = unique_temp_dir("locked_r");
    fs::create_dir_all(left.join("locked")).expect("create");
    fs::create_dir_all(right.join("locked")).expect("create");
    fs::write(left.join("locked/a.txt"), "a").expect("write");
    fs::set_permissions(right.join("locked"), fs::Permissions::from_mode(0o000)).expect("lock");

    let result = compare(&left, &right);
    fs::set_permissions(right.join("locked"), fs::Permissions::from_mode(0o755)).expect("unlock");
    let result = result.expect("compare");

    assert!(result.items.is_empty());
    assert_eq!(result.skipped.len(), 1);
    assert_eq!(result.skipped[0].rel_path, "locked");

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[cfg(unix)]
#[test]
fn compare_directories_drops_one_sided_folder_holding_a_skipped_item() {
    let left = unique_temp_dir("nested_skip_l");
    let right = unique_temp_dir("nested_skip_r");
    fs::create_dir_all(left.join("docs")).expect("create");
    fs::write(left.join("docs/ok.txt"), "ok").expect("write");
    std::os::unix::fs::symlink(left.join("missing"), left.join("docs/bad")).expect("symlink");

    let result = compare(&left, &right).expect("compare");

    // 폴더 통째 복사는 빼되, 읽을 수 있는 하위 파일은 개별로 남긴다.
    let items: Vec<&str> = result.items.iter().map(|i| i.rel_path.as_str()).collect();
    assert_eq!(items, vec!["docs/ok.txt"]);
    assert_eq!(result.skipped.len(), 1);
    assert_eq!(result.skipped[0].rel_path, "docs/bad");

    fs::remove_dir_all(left).expect("cleanup");
    fs::remove_dir_all(right).expect("cleanup");
}

#[test]
fn compare_directories_pairs_names_the_filesystem_treats_as_equal() {
    let left = unique_temp_dir("alias-left");
    let right = unique_temp_dir("alias-right");
    fs::write(left.join("\u{D55C}.txt"), "left").expect("write nfc");
    fs::write(right.join("\u{1112}\u{1161}\u{11AB}.txt"), "right!").expect("write nfd");

    // NFC/NFD를 구분하는 파일시스템(Linux 등)에서는 서로 다른 파일이 맞다.
    if right.join("\u{D55C}.txt").exists() {
        let items = compare(&left, &right).expect("compare").items;
        assert_eq!(items.len(), 1, "alias names must be one row");
        assert!(items[0].left_path.is_some() && items[0].right_path.is_some());
    }

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}

#[test]
fn compare_directories_hides_children_of_kind_mismatch() {
    let left = unique_temp_dir("kind-left");
    let right = unique_temp_dir("kind-right");
    fs::create_dir_all(left.join("item")).expect("create dir");
    fs::write(left.join("item/child"), "x").expect("write child");
    fs::write(right.join("item"), "file").expect("write file");

    let names: Vec<String> = compare(&left, &right)
        .expect("compare")
        .items
        .into_iter()
        .map(|item| item.rel_path)
        .collect();
    assert_eq!(names, vec!["item"]);

    fs::remove_dir_all(left).expect("cleanup left");
    fs::remove_dir_all(right).expect("cleanup right");
}
