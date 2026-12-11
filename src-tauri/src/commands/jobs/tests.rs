use super::commands::enqueue_job;
use super::execution::{build_retry_submission, is_cancellation_error, OPERATION_CANCELLED};
use super::persistence::{
    read_job_state_from_path, restore_job_engine_state, snapshot_persisted_state,
    write_job_state_to_path,
};
use super::state::{InternalJobRecord, JobEngineInner, PersistedJobEngineState};
use super::*;

#[test]
fn clear_finished_jobs_keeps_only_active_queue_entries() {
    let mut inner = JobEngineInner::default();
    inner.jobs.insert(
        "queued".into(),
        InternalJobRecord {
            record: JobRecord {
                id: "queued".into(),
                kind: JobKind::Copy,
                status: JobStatus::Queued,
                created_at: 1,
                updated_at: 1,
                progress: JobProgress::default(),
                error: None,
                result: None,
            },
            submission: JobSubmission::Copy {
                source_paths: vec!["/tmp/a".into()],
                target_path: "/tmp/b".into(),
                keep_both: None,
                overwrite: None,
            },
        },
    );
    inner.jobs.insert(
        "done".into(),
        InternalJobRecord {
            record: JobRecord {
                id: "done".into(),
                kind: JobKind::Delete,
                status: JobStatus::Completed,
                created_at: 1,
                updated_at: 2,
                progress: JobProgress::default(),
                error: None,
                result: None,
            },
            submission: JobSubmission::Delete {
                paths: vec!["/tmp/a".into()],
                permanent: None,
                confirmed_path_count: None,
            },
        },
    );

    inner
        .jobs
        .retain(|_, job| matches!(job.record.status, JobStatus::Queued | JobStatus::Running));

    assert!(inner.jobs.contains_key("queued"));
    assert!(!inner.jobs.contains_key("done"));
}

#[test]
fn persisted_snapshot_roundtrips_without_requeueing_queued_jobs() {
    let mut inner = JobEngineInner {
        next_id: 7,
        ..Default::default()
    };
    inner.jobs.insert(
        "job-1".into(),
        InternalJobRecord {
            record: JobRecord {
                id: "job-1".into(),
                kind: JobKind::Copy,
                status: JobStatus::Queued,
                created_at: 1,
                updated_at: 1,
                progress: JobProgress::default(),
                error: None,
                result: None,
            },
            submission: JobSubmission::Copy {
                source_paths: vec!["/tmp/a".into()],
                target_path: "/tmp/b".into(),
                keep_both: None,
                overwrite: None,
            },
        },
    );
    inner.jobs.insert(
        "job-2".into(),
        InternalJobRecord {
            record: JobRecord {
                id: "job-2".into(),
                kind: JobKind::Delete,
                status: JobStatus::Completed,
                created_at: 2,
                updated_at: 3,
                progress: JobProgress::default(),
                error: None,
                result: Some(JobResult::default()),
            },
            submission: JobSubmission::Delete {
                paths: vec!["/tmp/a".into()],
                permanent: None,
                confirmed_path_count: None,
            },
        },
    );

    let snapshot = snapshot_persisted_state(&inner);
    let restored = restore_job_engine_state(snapshot);

    assert_eq!(restored.next_id, 7);
    assert_eq!(restored.active_job_id, None);
    // 대기 작업은 재시작 후 자동 실행하지 않는다.
    assert!(restored.queue.is_empty());
    let queued = &restored.jobs["job-1"].record;
    assert_eq!(queued.status, JobStatus::Failed);
    assert_eq!(
        queued.error.as_deref(),
        Some("Not started before app restart.")
    );
    match build_retry_submission(&restored.jobs["job-1"]).expect("retry submission") {
        JobSubmission::Copy { source_paths, .. } => assert_eq!(source_paths, vec!["/tmp/a"]),
        other => panic!("unexpected retry submission: {other:?}"),
    }
    assert!(restored.jobs.contains_key("job-1"));
    assert!(restored.jobs.contains_key("job-2"));
    assert!(restored.cancel_flags.contains_key("job-1"));
    assert!(restored.cancel_flags.contains_key("job-2"));
}

#[test]
fn restore_job_engine_state_marks_running_jobs_as_failed() {
    let snapshot = PersistedJobEngineState {
        next_id: 3,
        jobs: vec![InternalJobRecord {
            record: JobRecord {
                id: "job-3".into(),
                kind: JobKind::Move,
                status: JobStatus::Running,
                created_at: 1,
                updated_at: 2,
                progress: JobProgress {
                    current: 1,
                    total: 5,
                    current_file: "foo".into(),
                    unit: "items".into(),
                },
                error: None,
                result: None,
            },
            submission: JobSubmission::Move {
                source_paths: vec!["/tmp/a".into()],
                target_dir: "/tmp/b".into(),
                overwrite: None,
            },
        }],
    };

    let restored = restore_job_engine_state(snapshot);
    let running = restored.jobs.get("job-3").expect("job restored");

    assert_eq!(running.record.status, JobStatus::Failed);
    assert_eq!(
        running.record.error.as_deref(),
        Some("Interrupted by app restart before completion.")
    );
    assert!(restored.queue.is_empty());
}

#[test]
fn restore_job_engine_state_sets_hydrated_flag() {
    let restored = restore_job_engine_state(PersistedJobEngineState::default());

    assert!(restored.hydrated);
    assert!(restored.jobs.is_empty());
    assert!(restored.queue.is_empty());
}

#[test]
fn build_retry_submission_skips_completed_copy_items() {
    let job = InternalJobRecord {
        record: JobRecord {
            id: "job-1".into(),
            kind: JobKind::Copy,
            status: JobStatus::Failed,
            created_at: 1,
            updated_at: 2,
            progress: JobProgress {
                current: 1,
                total: 3,
                current_file: "b.txt".into(),
                unit: "items".into(),
            },
            error: Some("Cancelled".into()),
            result: None,
        },
        submission: JobSubmission::Copy {
            source_paths: vec![
                "/tmp/a.txt".into(),
                "/tmp/b.txt".into(),
                "/tmp/c.txt".into(),
            ],
            target_path: "/dest".into(),
            keep_both: Some(false),
            overwrite: Some(true),
        },
    };

    let retry = build_retry_submission(&job).expect("retry submission");

    match retry {
        JobSubmission::Copy {
            source_paths,
            target_path,
            keep_both,
            overwrite,
        } => {
            assert_eq!(source_paths, vec!["/tmp/b.txt", "/tmp/c.txt"]);
            assert_eq!(target_path, "/dest");
            assert_eq!(keep_both, Some(false));
            assert_eq!(overwrite, Some(true));
        }
        other => panic!("unexpected retry submission: {other:?}"),
    }
}

#[test]
fn build_retry_submission_preserves_move_overwrite() {
    let job = InternalJobRecord {
        record: JobRecord {
            id: "job-1".into(),
            kind: JobKind::Move,
            status: JobStatus::Failed,
            created_at: 1,
            updated_at: 2,
            progress: JobProgress {
                current: 1,
                total: 3,
                current_file: "b.txt".into(),
                unit: "items".into(),
            },
            error: Some("Target path already exists".into()),
            result: None,
        },
        submission: JobSubmission::Move {
            source_paths: vec![
                "/tmp/a.txt".into(),
                "/tmp/b.txt".into(),
                "/tmp/c.txt".into(),
            ],
            target_dir: "/dest".into(),
            overwrite: Some(true),
        },
    };

    let retry = build_retry_submission(&job).expect("retry submission");

    match retry {
        JobSubmission::Move {
            source_paths,
            target_dir,
            overwrite,
        } => {
            assert_eq!(source_paths, vec!["/tmp/b.txt", "/tmp/c.txt"]);
            assert_eq!(target_dir, "/dest");
            assert_eq!(overwrite, Some(true));
        }
        other => panic!("unexpected retry submission: {other:?}"),
    }
}

#[test]
fn schedule_next_job_uses_tauri_runtime_spawn() {
    let source = include_str!("execution.rs");

    assert!(
        source.contains("tauri::async_runtime::spawn("),
        "schedule_next_job should spawn jobs on tauri::async_runtime to avoid panicking outside a Tokio runtime"
    );
    assert!(
        !source.contains("tokio::spawn("),
        "schedule_next_job should not call tokio::spawn directly from Tauri invoke handlers"
    );
}

#[test]
fn job_submission_deserializes_camel_case_copy_fields() {
    let submission = serde_json::from_value::<JobSubmission>(serde_json::json!({
        "kind": "copy",
        "sourcePaths": ["/tmp/a.txt"],
        "targetPath": "/tmp/dest",
        "keepBoth": true,
        "overwrite": true,
    }))
    .expect("camelCase copy payload should deserialize");

    match submission {
        JobSubmission::Copy {
            source_paths,
            target_path,
            keep_both,
            overwrite,
        } => {
            assert_eq!(source_paths, vec!["/tmp/a.txt"]);
            assert_eq!(target_path, "/tmp/dest");
            assert_eq!(keep_both, Some(true));
            assert_eq!(overwrite, Some(true));
        }
        other => panic!("unexpected submission: {other:?}"),
    }
}

#[test]
fn job_submission_deserializes_move_overwrite() {
    let submission = serde_json::from_value::<JobSubmission>(serde_json::json!({
        "kind": "move",
        "sourcePaths": ["/tmp/a.txt"],
        "targetDir": "/tmp/dest",
        "overwrite": true,
    }))
    .expect("camelCase move payload should deserialize");

    match submission {
        JobSubmission::Move {
            source_paths,
            target_dir,
            overwrite,
        } => {
            assert_eq!(source_paths, vec!["/tmp/a.txt"]);
            assert_eq!(target_dir, "/tmp/dest");
            assert_eq!(overwrite, Some(true));
        }
        other => panic!("unexpected submission: {other:?}"),
    }
}

fn create_job_state_test_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("mycommander_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn job_state_file_roundtrips_without_leaving_temp_file() {
    let dir = create_job_state_test_dir("job_state_roundtrip");
    let file_path = dir.join("job-queue.json");
    let inner = JobEngineInner {
        next_id: 7,
        ..Default::default()
    };

    write_job_state_to_path(&file_path, &inner).unwrap();

    assert_eq!(read_job_state_from_path(&file_path).unwrap().next_id, 7);
    assert!(!file_path.with_extension("json.tmp").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn corrupt_job_state_file_is_set_aside_and_starts_empty() {
    let dir = create_job_state_test_dir("job_state_corrupt");
    let file_path = dir.join("job-queue.json");
    std::fs::write(&file_path, "{\"nextId\": 3, \"jobs\": [").unwrap();

    let inner = read_job_state_from_path(&file_path).unwrap();

    assert!(inner.hydrated);
    assert!(inner.jobs.is_empty());
    assert!(!file_path.exists());
    assert!(file_path.with_extension("json.bad").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn build_retry_submission_skips_delete_items_in_execution_order() {
    let job = InternalJobRecord {
        record: JobRecord {
            id: "job-1".into(),
            kind: JobKind::Delete,
            status: JobStatus::Failed,
            created_at: 1,
            updated_at: 2,
            progress: JobProgress {
                current: 1,
                total: 2,
                current_file: "p".into(),
                unit: "items".into(),
            },
            error: Some("denied".into()),
            result: None,
        },
        // 실행기는 중첩 경로를 합치고 얕은 순서(/tmp/p, /tmp/q)로 지운다.
        submission: JobSubmission::Delete {
            paths: vec!["/tmp/p/child".into(), "/tmp/p".into(), "/tmp/q".into()],
            permanent: Some(true),
            confirmed_path_count: Some(3),
        },
    };

    match build_retry_submission(&job).expect("retry submission") {
        JobSubmission::Delete {
            paths,
            confirmed_path_count,
            ..
        } => {
            assert_eq!(paths, vec!["/tmp/q"]);
            assert_eq!(confirmed_path_count, Some(1));
        }
        other => panic!("unexpected retry submission: {other:?}"),
    }
}

#[test]
fn cancellation_is_not_inferred_from_paths_in_errors() {
    assert!(!is_cancellation_error(
        "Target path already exists: /tmp/cancelled/a.txt"
    ));
    assert!(is_cancellation_error("Operation cancelled."));
    assert!(is_cancellation_error("Archive creation was canceled."));
    assert!(is_cancellation_error(
        "Archive creation was canceled. stderr: x"
    ));
}

// 상수가 fs 모듈이 실제로 돌려주는 취소 문구와 같은지 고정한다.
#[test]
fn fs_operations_return_the_cancellation_constant() {
    use super::super::fs as fs_api;
    let flag = || {
        Some(std::sync::Arc::new(std::sync::atomic::AtomicBool::new(
            true,
        )))
    };
    let missing = std::env::temp_dir()
        .join("mycommander_missing_cancel_source")
        .to_string_lossy()
        .to_string();
    let target = std::env::temp_dir()
        .join("mycommander_missing_cancel_target")
        .to_string_lossy()
        .to_string();

    tauri::async_runtime::block_on(async {
        let copy = fs_api::copy_files_with_cancel_and_progress(
            vec![missing.clone()],
            target.clone(),
            None,
            None,
            flag(),
            |_| {},
        )
        .await;
        let moved = fs_api::move_files_with_cancel_and_progress(
            vec![missing.clone()],
            target.clone(),
            None,
            flag(),
            |_| {},
        )
        .await;
        let deleted = fs_api::delete_files_with_cancel_and_progress(
            vec![missing.clone()],
            true,
            flag(),
            |_| {},
        )
        .await;

        assert_eq!(copy.unwrap_err(), OPERATION_CANCELLED);
        assert_eq!(moved.unwrap_err(), OPERATION_CANCELLED);
        assert_eq!(deleted.unwrap_err(), OPERATION_CANCELLED);
    });
}

#[test]
fn enqueue_job_rolls_back_when_persisting_fails() {
    let mut inner = JobEngineInner::default();
    let submission = JobSubmission::Delete {
        paths: vec!["/tmp/a".into()],
        permanent: None,
        confirmed_path_count: None,
    };

    let result = enqueue_job(&mut inner, submission, |_| Err("disk full".into()));

    assert_eq!(result.unwrap_err(), "disk full");
    assert!(inner.queue.is_empty());
    assert!(inner.jobs.is_empty());
    assert!(inner.cancel_flags.is_empty());
}
