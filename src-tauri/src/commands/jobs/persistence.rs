//! 작업 큐 상태를 앱 데이터 폴더의 job-queue.json에 저장하고 복원한다.

use super::state::{JobEngineInner, PersistedJobEngineState};
use super::{JobProgress, JobStatus};
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(crate) fn snapshot_persisted_state(inner: &JobEngineInner) -> PersistedJobEngineState {
    let mut jobs = inner.jobs.values().cloned().collect::<Vec<_>>();
    jobs.sort_by_key(|job| job.record.created_at);
    PersistedJobEngineState {
        next_id: inner.next_id,
        jobs,
    }
}

/// 저장된 스냅샷에서 엔진 상태를 만든다. 실행 중이던 작업은 이어서 실행할 수 없어 실패로 표시하고, 대기 중이던 작업도 오래된 삭제 등이 뒤늦게 자동 실행되지 않도록 실패로 표시한다(재시도는 사용자가 직접 한다).
pub(crate) fn restore_job_engine_state(snapshot: PersistedJobEngineState) -> JobEngineInner {
    let mut inner = JobEngineInner {
        next_id: snapshot.next_id,
        active_job_id: None,
        queue: std::collections::VecDeque::new(),
        jobs: std::collections::HashMap::new(),
        cancel_flags: std::collections::HashMap::new(),
        hydrated: true,
    };

    for mut job in snapshot.jobs {
        if job.record.status == JobStatus::Running {
            job.record.status = JobStatus::Failed;
            job.record.error = Some("Interrupted by app restart before completion.".to_string());
            job.record.updated_at = now_ms();
        }

        if job.record.status == JobStatus::Queued {
            job.record.status = JobStatus::Failed;
            job.record.error = Some("Not started before app restart.".to_string());
            job.record.updated_at = now_ms();
            // 시작한 적이 없으므로 재시도가 모든 항목을 포함하도록 진행 수를 비운다.
            job.record.progress = JobProgress::default();
        }

        inner
            .cancel_flags
            .insert(job.record.id.clone(), Arc::new(AtomicBool::new(false)));
        inner.jobs.insert(job.record.id.clone(), job);
    }

    inner
}

fn persistence_file_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve app data dir: {error}"))?;
    Ok(app_dir.join("job-queue.json"))
}

pub(crate) fn persist_job_engine_state(
    app: &AppHandle,
    inner: &JobEngineInner,
) -> Result<(), String> {
    write_job_state_to_path(&persistence_file_path(app)?, inner)
}

// 쓰는 도중 종료돼도 기존 파일이 잘리지 않도록 임시 파일에 쓴 뒤 rename으로 교체한다.
pub(crate) fn write_job_state_to_path(
    file_path: &Path,
    inner: &JobEngineInner,
) -> Result<(), String> {
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Failed to create job state dir: {error}"))?;
    }

    let snapshot = snapshot_persisted_state(inner);
    let content = serde_json::to_string_pretty(&snapshot)
        .map_err(|error| format!("Failed to encode job state: {error}"))?;
    let temp_path = file_path.with_extension("json.tmp");
    fs::write(&temp_path, content)
        .map_err(|error| format!("Failed to write job state temp file: {error}"))?;
    fs::rename(&temp_path, file_path)
        .map_err(|error| format!("Failed to finalize job state: {error}"))
}

/// 처음 한 번만 디스크에서 읽는다(hydrated 플래그).
pub(crate) fn hydrate_job_engine_state(
    app: &AppHandle,
    inner: &mut JobEngineInner,
) -> Result<(), String> {
    if inner.hydrated {
        return Ok(());
    }

    *inner = read_job_state_from_path(&persistence_file_path(app)?)?;
    Ok(())
}

// 파일이 없거나 깨졌으면 빈 상태로 시작한다. 깨진 파일은 `.bad`로 옮겨 두어 매번 같은 오류로 막히지 않게 한다.
pub(crate) fn read_job_state_from_path(file_path: &Path) -> Result<JobEngineInner, String> {
    if !file_path.exists() {
        return Ok(restore_job_engine_state(PersistedJobEngineState::default()));
    }

    let content = fs::read_to_string(file_path)
        .map_err(|error| format!("Failed to read job state: {error}"))?;
    match serde_json::from_str::<PersistedJobEngineState>(&content) {
        Ok(snapshot) => Ok(restore_job_engine_state(snapshot)),
        Err(_) => {
            fs::rename(file_path, file_path.with_extension("json.bad"))
                .map_err(|error| format!("Failed to set aside corrupt job state: {error}"))?;
            Ok(restore_job_engine_state(PersistedJobEngineState::default()))
        }
    }
}
