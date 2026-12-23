//! 작업 큐의 공개 모델(종류·상태·진행률·결과·제출 payload). 직렬화 형식이 프런트엔드·저장 파일과 맞물린다.

pub(crate) mod commands;
pub(crate) mod execution;
mod paths;
pub(crate) mod persistence;
pub(crate) mod state;

use serde::{Deserialize, Serialize};

pub use state::JobEngineState;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum JobKind {
    Copy,
    Move,
    Delete,
    Zip,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
/// Queued -> Running -> Completed/Failed/Cancelled 순으로 진행한다. 재시작 시 Running과 Queued는 Failed로 복원된다(persistence 참고).
pub enum JobStatus {
    Queued,
    Running,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    pub current: u64,
    pub total: u64,
    pub current_file: String,
    pub unit: String,
}

impl Default for JobProgress {
    fn default() -> Self {
        Self {
            current: 0,
            total: 0,
            current_file: String::new(),
            unit: "items".to_string(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct JobResult {
    // 작업 뒤 UI가 다시 읽어야 할 디렉터리와 영향받은 항목 경로.
    pub affected_directories: Vec<String>,
    pub affected_entry_paths: Vec<String>,
    pub archive_path: Option<String>,
    pub saved_names: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobRecord {
    pub id: String,
    pub kind: JobKind,
    pub status: JobStatus,
    pub created_at: u64,
    pub updated_at: u64,
    pub progress: JobProgress,
    pub error: Option<String>,
    pub result: Option<JobResult>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
// rename_all은 variant 이름에만 적용되므로 필드는 snake_case로 직렬화된다. alias는 camelCase 입력도 받기 위한 것이다.
pub enum JobSubmission {
    Copy {
        #[serde(alias = "sourcePaths")]
        source_paths: Vec<String>,
        #[serde(alias = "targetPath")]
        target_path: String,
        #[serde(alias = "keepBoth")]
        keep_both: Option<bool>,
        overwrite: Option<bool>,
    },
    Move {
        #[serde(alias = "sourcePaths")]
        source_paths: Vec<String>,
        #[serde(alias = "targetDir")]
        target_dir: String,
        overwrite: Option<bool>,
    },
    Delete {
        paths: Vec<String>,
        permanent: Option<bool>,
        #[serde(alias = "confirmedPathCount")]
        confirmed_path_count: Option<usize>,
    },
    ZipDirectory {
        path: String,
        // 배포용 압축(캐시·의존성·환경 파일 제외). 저장된 이전 작업에는 없으므로 기본값은 false다.
        #[serde(default)]
        distribution: bool,
    },
    ZipSelection {
        paths: Vec<String>,
        #[serde(alias = "targetDir")]
        target_dir: String,
        #[serde(alias = "archiveName")]
        archive_name: String,
        #[serde(default)]
        distribution: bool,
    },
}

impl JobSubmission {
    /// 제출 종류를 기록용 JobKind로 바꾼다. 폴더 압축과 선택 압축은 모두 Zip이다.
    pub(crate) fn kind(&self) -> JobKind {
        match self {
            JobSubmission::Copy { .. } => JobKind::Copy,
            JobSubmission::Move { .. } => JobKind::Move,
            JobSubmission::Delete { .. } => JobKind::Delete,
            JobSubmission::ZipDirectory { .. } | JobSubmission::ZipSelection { .. } => JobKind::Zip,
        }
    }
}

#[cfg(test)]
mod tests;
