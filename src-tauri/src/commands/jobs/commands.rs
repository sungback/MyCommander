//! 작업 큐 Tauri 명령(제출·조회·정리·재시도·취소). 상태는 JobEngineState 락으로 보호한다.

use super::super::fs as fs_api;
use super::execution::{
    build_retry_submission, emit_job_update, public_records, schedule_next_job,
};
use super::persistence::{hydrate_job_engine_state, now_ms, persist_job_engine_state};
use super::state::{keep_active_jobs_only, InternalJobRecord, JobEngineInner};
use super::{JobEngineState, JobKind, JobProgress, JobRecord, JobStatus, JobSubmission};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, State};

// 저장에 실패하면 큐와 기록에서 다시 빼서, 실패로 알린 작업이 나중에 실행되지 않게 한다.
pub(super) fn enqueue_job(
    inner: &mut JobEngineInner,
    job: JobSubmission,
    persist: impl FnOnce(&JobEngineInner) -> Result<(), String>,
) -> Result<JobRecord, String> {
    inner.next_id += 1;
    let now = now_ms();
    let id = format!("job-{}", inner.next_id);
    let record = JobRecord {
        id: id.clone(),
        kind: job.kind(),
        status: JobStatus::Queued,
        created_at: now,
        updated_at: now,
        progress: JobProgress::default(),
        error: None,
        result: None,
    };
    inner.queue.push_back(id.clone());
    inner.jobs.insert(
        id.clone(),
        InternalJobRecord {
            record: record.clone(),
            submission: job,
        },
    );
    inner
        .cancel_flags
        .insert(id.clone(), Arc::new(AtomicBool::new(false)));

    if let Err(error) = persist(inner) {
        inner.queue.retain(|queued_id| queued_id != &id);
        inner.jobs.remove(&id);
        inner.cancel_flags.remove(&id);
        return Err(error);
    }
    Ok(record)
}

/// 작업을 큐에 넣고 저장한 뒤 실행을 예약한다. id 발급·큐 등록·저장은 락 안에서, 이벤트 발행과 스케줄링은 락을 푼 뒤에 한다.
#[tauri::command(rename_all = "snake_case")]
pub fn submit_job(
    app: AppHandle,
    state: State<'_, JobEngineState>,
    job: JobSubmission,
) -> Result<JobRecord, String> {
    let record = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Failed to lock job engine state".to_string())?;
        // 첫 호출 때 디스크에 저장된 이전 작업 이력을 불러온다(이미 불러왔으면 아무것도 하지 않는다).
        hydrate_job_engine_state(&app, &mut inner)?;
        enqueue_job(&mut inner, job, |inner| {
            persist_job_engine_state(&app, inner)
        })?
    };

    emit_job_update(&app, &record);
    schedule_next_job(app, state.inner.clone());
    Ok(record)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_jobs(
    app: AppHandle,
    state: State<'_, JobEngineState>,
) -> Result<Vec<JobRecord>, String> {
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| "Failed to lock job engine state".to_string())?;
    hydrate_job_engine_state(&app, &mut inner)?;
    Ok(public_records(&inner))
}

/// 대기·실행 중인 작업만 남기고 끝난 작업 기록을 지운다.
#[tauri::command(rename_all = "snake_case")]
pub fn clear_finished_jobs(app: AppHandle, state: State<'_, JobEngineState>) -> Result<(), String> {
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| "Failed to lock job engine state".to_string())?;
    hydrate_job_engine_state(&app, &mut inner)?;
    keep_active_jobs_only(&mut inner);
    let active_job_ids = inner
        .jobs
        .keys()
        .cloned()
        .collect::<std::collections::HashSet<String>>();
    inner
        .cancel_flags
        .retain(|job_id, _| active_job_ids.contains(job_id));
    persist_job_engine_state(&app, &inner)?;
    Ok(())
}

/// 끝난 작업의 제출 내용을 새 작업으로 다시 제출한다. 대기·실행 중인 작업은 재시도할 수 없다.
#[tauri::command(rename_all = "snake_case")]
pub fn retry_job(
    app: AppHandle,
    state: State<'_, JobEngineState>,
    job_id: String,
) -> Result<JobRecord, String> {
    let submission = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Failed to lock job engine state".to_string())?;
        hydrate_job_engine_state(&app, &mut inner)?;
        let Some(job) = inner.jobs.get(&job_id) else {
            return Err("Job not found".to_string());
        };

        if matches!(job.record.status, JobStatus::Queued | JobStatus::Running) {
            return Err("Only finished jobs can be retried".to_string());
        }

        build_retry_submission(job)?
    };

    submit_job(app, state, submission)
}

/// 대기 중 작업은 즉시 취소 상태로 바꾸고, 실행 중 작업은 취소 플래그만 세워 실행기가 스스로 멈추게 한다.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_job(
    app: AppHandle,
    state: State<'_, JobEngineState>,
    job_id: String,
) -> Result<JobRecord, String> {
    let queued_cancelled = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Failed to lock job engine state".to_string())?;
        hydrate_job_engine_state(&app, &mut inner)?;

        let is_queued = inner
            .jobs
            .get(&job_id)
            .is_some_and(|job| job.record.status == JobStatus::Queued);

        if is_queued {
            inner.queue = inner
                .queue
                .iter()
                .filter(|queued_id| queued_id.as_str() != job_id)
                .cloned()
                .collect::<std::collections::VecDeque<String>>();

            if let Some(job) = inner.jobs.get_mut(&job_id) {
                job.record.status = JobStatus::Cancelled;
                job.record.updated_at = now_ms();
                job.record.error = Some("Cancelled before start".to_string());
                let cloned = job.record.clone();
                inner.cancel_flags.remove(&job_id);
                persist_job_engine_state(&app, &inner)?;
                Some(cloned)
            } else {
                None
            }
        } else {
            None
        }
    };

    if let Some(record) = queued_cancelled {
        emit_job_update(&app, &record);
        return Ok(record);
    }

    {
        let inner = state
            .inner
            .lock()
            .map_err(|_| "Failed to lock job engine state".to_string())?;
        let Some(job) = inner.jobs.get(&job_id) else {
            return Err("Job not found".to_string());
        };

        if inner.active_job_id.as_deref() == Some(job_id.as_str()) {
            if let Some(cancel_flag) = inner.cancel_flags.get(&job_id) {
                cancel_flag.store(true, Ordering::SeqCst);
            }

            // zip은 취소 플래그를 보지 않고 별도 취소 경로(cancel_zip_operation)를 쓴다.
            if job.record.kind == JobKind::Zip {
                fs_api::cancel_zip_operation()?;
            }

            return Ok(job.record.clone());
        }
    }

    Err("Only queued or active jobs can be cancelled.".to_string())
}
