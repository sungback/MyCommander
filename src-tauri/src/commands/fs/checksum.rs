// 파일 체크섬 계산·검증 명령. 작업(job_id)별 취소와 진행 이벤트를 지원한다.
use md5::Md5;
use regex::Regex;
use serde::Serialize;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;

const READ_BUFFER_BYTES: usize = 1024 * 1024;
// 진행 이벤트는 이 간격보다 자주 보내지 않는다.
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const CHECKSUM_PROGRESS_EVENT: &str = "checksum-progress";
// 체크섬 파일은 작은 텍스트이므로 이 크기를 넘으면 읽지 않는다.
const MAX_CHECKSUM_FILE_BYTES: u64 = 8 * 1024 * 1024;
pub(crate) const CHECKSUM_CANCELLED: &str = "cancelled";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChecksumAlgorithm {
    Crc32,
    Md5,
    Sha1,
    Sha256,
}

impl ChecksumAlgorithm {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "crc32" => Ok(Self::Crc32),
            "md5" => Ok(Self::Md5),
            "sha1" => Ok(Self::Sha1),
            "sha256" => Ok(Self::Sha256),
            other => Err(format!("Unsupported checksum algorithm: {other}")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Crc32 => "crc32",
            Self::Md5 => "md5",
            Self::Sha1 => "sha1",
            Self::Sha256 => "sha256",
        }
    }

    // GNU 형식 줄에는 알고리즘 표기가 없어 해시 문자열 길이로 추정한다.
    fn from_hex_len(len: usize) -> Option<Self> {
        match len {
            8 => Some(Self::Crc32),
            32 => Some(Self::Md5),
            40 => Some(Self::Sha1),
            64 => Some(Self::Sha256),
            _ => None,
        }
    }

    fn from_bsd_label(label: &str) -> Option<Self> {
        match label.to_ascii_uppercase().replace('-', "").as_str() {
            "CRC32" => Some(Self::Crc32),
            "MD5" => Some(Self::Md5),
            "SHA1" => Some(Self::Sha1),
            "SHA256" => Some(Self::Sha256),
            _ => None,
        }
    }
}

// 알고리즘별 해시러를 하나로 묶어, 파일을 한 번만 읽고 여러 알고리즘을 동시에 계산하게 한다.
enum Hasher {
    Crc32(crc32fast::Hasher),
    Md5(Md5),
    Sha1(Sha1),
    Sha256(Sha256),
}

impl Hasher {
    fn new(algorithm: ChecksumAlgorithm) -> Self {
        match algorithm {
            ChecksumAlgorithm::Crc32 => Self::Crc32(crc32fast::Hasher::new()),
            ChecksumAlgorithm::Md5 => Self::Md5(Md5::new()),
            ChecksumAlgorithm::Sha1 => Self::Sha1(Sha1::new()),
            ChecksumAlgorithm::Sha256 => Self::Sha256(Sha256::new()),
        }
    }

    fn update(&mut self, bytes: &[u8]) {
        match self {
            Self::Crc32(hasher) => hasher.update(bytes),
            Self::Md5(hasher) => hasher.update(bytes),
            Self::Sha1(hasher) => hasher.update(bytes),
            Self::Sha256(hasher) => hasher.update(bytes),
        }
    }

    fn finalize_hex(self) -> String {
        match self {
            Self::Crc32(hasher) => format!("{:08x}", hasher.finalize()),
            Self::Md5(hasher) => to_hex(&hasher.finalize()),
            Self::Sha1(hasher) => to_hex(&hasher.finalize()),
            Self::Sha256(hasher) => to_hex(&hasher.finalize()),
        }
    }
}

pub(crate) fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

// 취소 요청을 job_id별 플래그로 관리한다.
fn cancel_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

// 등록된 job_id를 Drop에서 항상 해제한다. 오류나 취소로 일찍 끝나도 같은 job_id를 다시 쓸 수 있다.
pub(crate) struct CancelGuard {
    job_id: String,
    pub(crate) flag: Arc<AtomicBool>,
}

impl CancelGuard {
    pub(crate) fn register(job_id: &str) -> Result<Self, String> {
        let mut registry = cancel_registry()
            .lock()
            .map_err(|_| "Checksum state is unavailable.".to_string())?;
        if registry.contains_key(job_id) {
            return Err(format!("Checksum job already running: {job_id}"));
        }
        let flag = Arc::new(AtomicBool::new(false));
        registry.insert(job_id.to_string(), flag.clone());
        Ok(Self {
            job_id: job_id.to_string(),
            flag,
        })
    }
}

impl Drop for CancelGuard {
    fn drop(&mut self) {
        if let Ok(mut registry) = cancel_registry().lock() {
            registry.remove(&self.job_id);
        }
    }
}

// 프런트엔드로 보내는 진행 상황. 파일 하나 안의 읽은 바이트와 전체 파일 순번을 함께 담는다.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChecksumProgress {
    pub job_id: String,
    pub file_index: usize,
    pub file_count: usize,
    pub file_name: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
}

type ProgressSink = Box<dyn Fn(ChecksumProgress) + Send>;

pub(crate) struct ProgressReporter {
    sink: Option<ProgressSink>,
    job_id: String,
    file_count: usize,
    file_index: usize,
    file_name: String,
    bytes_done: u64,
    bytes_total: u64,
    last_emit: Option<Instant>,
}

impl ProgressReporter {
    // 진행을 보내지 않는 보고자. 테스트에서만 쓴다.
    #[cfg(test)]
    pub(crate) fn none() -> Self {
        Self::with_sink(None, String::new(), 0)
    }

    fn with_sink(sink: Option<ProgressSink>, job_id: String, file_count: usize) -> Self {
        Self {
            sink,
            job_id,
            file_count,
            file_index: 0,
            file_name: String::new(),
            bytes_done: 0,
            bytes_total: 0,
            last_emit: None,
        }
    }

    fn for_app(app: tauri::AppHandle, job_id: String, file_count: usize) -> Self {
        let sink: ProgressSink = Box::new(move |progress| {
            let _ = app.emit(CHECKSUM_PROGRESS_EVENT, progress);
        });
        Self::with_sink(Some(sink), job_id, file_count)
    }

    // 다음 파일로 넘어간다. 순번은 1부터 센다.
    fn next_file(&mut self, name: &str) {
        self.file_index += 1;
        self.file_name = name.to_string();
        self.bytes_done = 0;
        self.bytes_total = 0;
    }

    fn begin(&mut self, bytes_total: u64) {
        self.bytes_total = bytes_total;
        self.bytes_done = 0;
        self.emit(true);
    }

    fn advance(&mut self, bytes: u64) {
        self.bytes_done += bytes;
        self.emit(false);
    }

    fn end(&mut self) {
        self.emit(true);
    }

    // force가 아니면 PROGRESS_EMIT_INTERVAL 안에서는 건너뛴다(큰 파일에서 이벤트 폭주 방지).
    fn emit(&mut self, force: bool) {
        let Some(sink) = &self.sink else {
            return;
        };
        let due = self
            .last_emit
            .map(|last| last.elapsed() >= PROGRESS_EMIT_INTERVAL)
            .unwrap_or(true);
        if !force && !due {
            return;
        }
        self.last_emit = Some(Instant::now());
        sink(ChecksumProgress {
            job_id: self.job_id.clone(),
            file_index: self.file_index,
            file_count: self.file_count,
            file_name: self.file_name.clone(),
            bytes_done: self.bytes_done,
            bytes_total: self.bytes_total,
        });
    }
}

// 진행 보고 없이 해시만 계산한다. 테스트에서만 쓴다.
#[cfg(test)]
fn hash_file(
    path: &Path,
    algorithms: &[ChecksumAlgorithm],
    cancel: &AtomicBool,
) -> Result<Vec<(ChecksumAlgorithm, String)>, String> {
    hash_file_with_progress(path, algorithms, cancel, &mut ProgressReporter::none())
}

fn hash_file_with_progress(
    path: &Path,
    algorithms: &[ChecksumAlgorithm],
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
) -> Result<Vec<(ChecksumAlgorithm, String)>, String> {
    // FIFO 등은 여는 순간부터 멈출 수 있으므로 열기 전에 일반 파일인지 확인한다.
    if !std::fs::metadata(path)
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("일반 파일만 체크섬을 계산할 수 있습니다.".to_string());
    }
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    progress.begin(file.metadata().map(|metadata| metadata.len()).unwrap_or(0));
    let mut hashers: Vec<(ChecksumAlgorithm, Hasher)> = algorithms
        .iter()
        .map(|algorithm| (*algorithm, Hasher::new(*algorithm)))
        .collect();
    let mut buffer = vec![0u8; READ_BUFFER_BYTES];

    // 1MB 청크마다 취소를 확인해 큰 파일도 빨리 멈춘다.
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(CHECKSUM_CANCELLED.to_string());
        }
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        for (_, hasher) in hashers.iter_mut() {
            hasher.update(&buffer[..read]);
        }
        progress.advance(read as u64);
    }
    progress.end();

    Ok(hashers
        .into_iter()
        .map(|(algorithm, hasher)| (algorithm, hasher.finalize_hex()))
        .collect())
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct ChecksumValue {
    pub algorithm: String,
    pub value: String,
}

// 파일 하나의 결과. 계산에 실패하면 hashes는 비고 error에 사유가 들어간다.
#[derive(Serialize, Debug)]
pub struct ChecksumFileResult {
    pub path: String,
    pub name: String,
    pub hashes: Vec<ChecksumValue>,
    pub error: Option<String>,
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

// 파일별 실패(폴더, 읽기 오류)는 결과에 기록하고 계속 진행한다. 취소만 전체를 중단시킨다.
fn compute_checksums_blocking(
    paths: Vec<String>,
    algorithms: Vec<ChecksumAlgorithm>,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
) -> Result<Vec<ChecksumFileResult>, String> {
    let mut results = Vec::with_capacity(paths.len());
    for path in paths {
        let path_buf = PathBuf::from(&path);
        let name = file_name_of(&path_buf);
        progress.next_file(&name);
        let outcome = if path_buf.is_dir() {
            Err("폴더는 체크섬을 계산할 수 없습니다.".to_string())
        } else {
            hash_file_with_progress(&path_buf, &algorithms, cancel, progress)
        };

        match outcome {
            Ok(hashes) => results.push(ChecksumFileResult {
                path,
                name,
                hashes: hashes
                    .into_iter()
                    .map(|(algorithm, value)| ChecksumValue {
                        algorithm: algorithm.as_str().to_string(),
                        value,
                    })
                    .collect(),
                error: None,
            }),
            Err(error) if error == CHECKSUM_CANCELLED => return Err(error),
            Err(error) => results.push(ChecksumFileResult {
                path,
                name,
                hashes: Vec::new(),
                error: Some(error),
            }),
        }
    }
    Ok(results)
}

/// 선택한 파일들의 체크섬을 계산한다. `job_id`는 진행 이벤트와 `cancel_checksum`이 작업을 가리키는 키이다.
#[tauri::command(rename_all = "snake_case")]
pub async fn compute_checksums(
    app: tauri::AppHandle,
    paths: Vec<String>,
    algorithms: Vec<String>,
    job_id: String,
) -> Result<Vec<ChecksumFileResult>, String> {
    if paths.is_empty() {
        return Err("No files to checksum.".to_string());
    }
    let mut parsed = Vec::new();
    for algorithm in &algorithms {
        let algorithm = ChecksumAlgorithm::parse(algorithm)?;
        if !parsed.contains(&algorithm) {
            parsed.push(algorithm);
        }
    }
    if parsed.is_empty() {
        return Err("No checksum algorithm selected.".to_string());
    }

    let guard = CancelGuard::register(&job_id)?;
    let mut progress = ProgressReporter::for_app(app, job_id, paths.len());
    tauri::async_runtime::spawn_blocking(move || {
        compute_checksums_blocking(paths, parsed, &guard.flag, &mut progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 실행 중인 작업에 취소를 요청한다. 이미 끝났거나 없는 job_id는 오류 없이 무시한다.
#[tauri::command(rename_all = "snake_case")]
pub fn cancel_checksum(job_id: String) -> Result<(), String> {
    request_cancel(&job_id)
}

/// job_id로 등록된 작업에 취소를 표시한다. 체크섬·중복 파일 찾기·검색이 함께 쓴다.
pub(crate) fn request_cancel(job_id: &str) -> Result<(), String> {
    let registry = cancel_registry()
        .lock()
        .map_err(|_| "Checksum state is unavailable.".to_string())?;
    if let Some(flag) = registry.get(job_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedChecksumLine {
    name: String,
    expected: String,
    algorithm: ChecksumAlgorithm,
}

// 지원 형식: BSD(`SHA256 (파일) = 해시`), GNU(`해시  파일`), SFV(`파일 CRC32`, 확장자 .sfv일 때만).
// 빈 줄·주석(; #)·BOM은 무시하고, 해석할 수 없는 줄은 건너뛴다.
fn parse_checksum_text(text: &str, is_sfv: bool) -> Vec<ParsedChecksumLine> {
    let bsd =
        Regex::new(r"^([A-Za-z0-9-]+)\s*\((.+)\)\s*=\s*([0-9a-fA-F]+)$").expect("valid regex");
    let gnu = Regex::new(r"^([0-9a-fA-F]+)\s+[ *]?(.+)$").expect("valid regex");
    let sfv = Regex::new(r"^(.+?)\s+([0-9a-fA-F]{8})$").expect("valid regex");

    text.trim_start_matches('\u{feff}')
        .lines()
        .filter_map(|raw| {
            let line = raw.trim();
            if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
                return None;
            }
            if is_sfv {
                let captures = sfv.captures(line)?;
                return Some(ParsedChecksumLine {
                    name: captures[1].to_string(),
                    expected: captures[2].to_ascii_lowercase(),
                    algorithm: ChecksumAlgorithm::Crc32,
                });
            }
            if let Some(captures) = bsd.captures(line) {
                let algorithm = ChecksumAlgorithm::from_bsd_label(&captures[1])?;
                return Some(ParsedChecksumLine {
                    name: captures[2].to_string(),
                    expected: captures[3].to_ascii_lowercase(),
                    algorithm,
                });
            }
            let captures = gnu.captures(line)?;
            let algorithm = ChecksumAlgorithm::from_hex_len(captures[1].len())?;
            Some(ParsedChecksumLine {
                name: captures[2].to_string(),
                expected: captures[1].to_ascii_lowercase(),
                algorithm,
            })
        })
        .collect()
}

// 체크섬 파일 폴더 밖을 가리키는 이름(절대 경로, ..)은 확인 대상에서 막는다.
fn resolve_listed_path(base_dir: &Path, name: &str) -> Result<PathBuf, String> {
    let relative = Path::new(name);
    let escapes = relative.is_absolute()
        || relative.components().any(|component| {
            matches!(
                component,
                // Windows의 "/name"은 is_absolute()가 false라 RootDir로 따로 막는다.
                Component::ParentDir | Component::Prefix(_) | Component::RootDir
            )
        });
    if escapes {
        return Err("체크섬 파일 폴더 밖의 경로는 확인하지 않습니다.".to_string());
    }
    Ok(base_dir.join(relative))
}

#[derive(Serialize, Debug)]
pub struct ChecksumVerifyEntry {
    pub name: String,
    pub path: String,
    pub algorithm: String,
    pub expected: String,
    pub actual: Option<String>,
    // ok | mismatch | missing | error
    pub status: String,
    pub error: Option<String>,
}

// 체크섬 파일의 각 줄을 같은 폴더 기준 파일과 비교한다.
// 상태: 없는 파일은 missing, 해시가 다르면 mismatch, 폴더 밖 경로·읽기 실패는 error로 두고 계속 진행한다.
fn verify_checksum_file_blocking(
    checksum_path: String,
    cancel: &AtomicBool,
    progress: &mut ProgressReporter,
) -> Result<Vec<ChecksumVerifyEntry>, String> {
    let checksum_path = PathBuf::from(checksum_path);
    let metadata = std::fs::metadata(&checksum_path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_CHECKSUM_FILE_BYTES {
        return Err("체크섬 파일을 읽을 수 없습니다(파일이 아니거나 너무 큽니다).".to_string());
    }
    let bytes = std::fs::read(&checksum_path).map_err(|error| error.to_string())?;
    // 인코딩이 달라도 해시와 파일 이름 대부분은 ASCII이므로 깨진 바이트는 대체 문자로 읽는다.
    let text = String::from_utf8_lossy(&bytes);
    let is_sfv = checksum_path
        .extension()
        .map(|extension| extension.eq_ignore_ascii_case("sfv"))
        .unwrap_or(false);
    let lines = parse_checksum_text(&text, is_sfv);
    if lines.is_empty() {
        return Err("인식할 수 있는 체크섬 항목이 없습니다.".to_string());
    }
    let base_dir = checksum_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();

    let mut entries = Vec::with_capacity(lines.len());
    progress.file_count = lines.len();
    for line in lines {
        progress.next_file(&line.name);
        let mut entry = ChecksumVerifyEntry {
            name: line.name.clone(),
            path: String::new(),
            algorithm: line.algorithm.as_str().to_string(),
            expected: line.expected.clone(),
            actual: None,
            status: "error".to_string(),
            error: None,
        };
        match resolve_listed_path(&base_dir, &line.name) {
            Err(error) => entry.error = Some(error),
            Ok(path) => {
                entry.path = path.to_string_lossy().into_owned();
                if !path.is_file() {
                    entry.status = "missing".to_string();
                } else {
                    match hash_file_with_progress(&path, &[line.algorithm], cancel, progress) {
                        Ok(hashes) => {
                            let actual = hashes.into_iter().next().map(|(_, value)| value);
                            entry.status = if actual.as_deref() == Some(line.expected.as_str()) {
                                "ok"
                            } else {
                                "mismatch"
                            }
                            .to_string();
                            entry.actual = actual;
                        }
                        Err(error) if error == CHECKSUM_CANCELLED => return Err(error),
                        Err(error) => entry.error = Some(error),
                    }
                }
            }
        }
        entries.push(entry);
    }
    Ok(entries)
}

/// 체크섬 파일(.sfv, .md5, .sha256 등)을 읽어 나열된 파일들을 검증한다.
#[tauri::command(rename_all = "snake_case")]
pub async fn verify_checksum_file(
    app: tauri::AppHandle,
    checksum_path: String,
    job_id: String,
) -> Result<Vec<ChecksumVerifyEntry>, String> {
    let guard = CancelGuard::register(&job_id)?;
    // 항목 수는 체크섬 파일을 읽은 뒤에 정해지므로 verify 안에서 채운다.
    let mut progress = ProgressReporter::for_app(app, job_id, 0);
    tauri::async_runtime::spawn_blocking(move || {
        verify_checksum_file_blocking(checksum_path, &guard.flag, &mut progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
#[path = "checksum_tests.rs"]
mod tests;
