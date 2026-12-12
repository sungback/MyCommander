//! 파일 작업 모듈이 함께 쓰는 진행률 타입, 외부 명령 오류 정리, 취소 확인, 경로 검증.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};

/// "fs-progress" 이벤트와 작업 큐 진행률에 쓰는 값. unit은 current/total의 단위("items" 등)다.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressPayload {
    pub operation: String,
    pub current: u64,
    pub total: u64,
    pub current_file: String,
    pub unit: String,
}

/// 외부 명령 실패를 종료 코드와 stderr/stdout 요약 한 줄로 만든다.
#[cfg(not(target_os = "windows"))]
pub(crate) fn format_command_failure(command_name: &str, output: &std::process::Output) -> String {
    let status = output
        .status
        .code()
        .map(|code| code.to_string())
        .unwrap_or_else(|| "terminated by signal".to_string());
    let stderr = compact_command_output(&output.stderr);
    let stdout = compact_command_output(&output.stdout);
    let mut details = Vec::new();

    if let Some(stderr) = stderr {
        details.push(format!("stderr: {stderr}"));
    }
    if let Some(stdout) = stdout {
        details.push(format!("stdout: {stdout}"));
    }

    if details.is_empty() {
        format!("{command_name} exited with status {status}")
    } else {
        format!(
            "{command_name} exited with status {status} ({})",
            details.join(" | ")
        )
    }
}

// Windows 빌드에서는 테스트만 쓴다.
#[cfg(any(test, not(target_os = "windows")))]
pub(crate) fn compact_command_output(output: &[u8]) -> Option<String> {
    // Windows 명령은 로컬 코드페이지(한국어 환경에서는 CP949)로 출력할 수 있어, UTF-8이 아니면 EUC-KR로 해석한다.
    #[cfg(target_os = "windows")]
    let text = if let Ok(s) = std::str::from_utf8(output) {
        std::borrow::Cow::Borrowed(s)
    } else {
        let (decoded, _, _) = encoding_rs::EUC_KR.decode(output);
        decoded
    };

    #[cfg(not(target_os = "windows"))]
    let text = String::from_utf8_lossy(output);

    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        None
    } else {
        Some(compact)
    }
}

/// 압축 해제 도구 출력에서 손상된 zip 징후가 있는지 보고 사용자용 메시지를 고른다.
#[cfg(not(target_os = "windows"))]
pub(crate) fn describe_invalid_zip_problem<'a, I>(outputs: I) -> &'static str
where
    I: IntoIterator<Item = &'a std::process::Output>,
{
    if outputs
        .into_iter()
        .any(command_output_indicates_invalid_zip)
    {
        "Archive appears to be corrupted or incomplete."
    } else {
        "Archive extraction failed."
    }
}

#[cfg(not(target_os = "windows"))]
fn command_output_indicates_invalid_zip(output: &std::process::Output) -> bool {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    indicates_invalid_zip_message(&stderr) || indicates_invalid_zip_message(&stdout)
}

// 도구마다 문구가 달라 알려진 오류 문구를 소문자로 비교한다.
// Windows 빌드에서는 테스트만 쓴다.
#[cfg(any(test, not(target_os = "windows")))]
pub(crate) fn indicates_invalid_zip_message(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();

    lower.contains("pkzip signature")
        || lower.contains("end-of-central-directory signature not found")
        || lower.contains("cannot find zipfile directory")
        || lower.contains("not a zip archive")
        || lower.contains("central directory")
}

/// 취소 플래그가 없거나 꺼져 있으면 false.
pub(crate) fn is_operation_cancelled(cancel_flag: Option<&AtomicBool>) -> bool {
    cancel_flag.is_some_and(|flag| flag.load(Ordering::SeqCst))
}

/// IPC로 받은 경로의 최소 검증. NUL 문자, 상대 경로, ".." 이동을 거부해 의도하지 않은 위치를 건드리지 못하게 한다.
pub(crate) fn validate_fs_path(path: &str) -> Result<(), String> {
    if path.contains('\0') {
        return Err(format!("Path contains null byte: {path:?}"));
    }
    let p = std::path::Path::new(path);
    if !p.is_absolute() {
        return Err(format!("Path must be absolute: {path:?}"));
    }
    use std::path::Component;
    for component in p.components() {
        if component == Component::ParentDir {
            return Err(format!("Path must not contain '..' traversal: {path:?}"));
        }
    }
    Ok(())
}

pub(crate) fn validate_fs_paths(paths: &[String]) -> Result<(), String> {
    for path in paths {
        validate_fs_path(path)?;
    }
    Ok(())
}

/// 파일시스템이 같은 항목으로 보는지 비교하기 위한 식별자. 대소문자·NFC/NFD만 다른 이름도 같게 나온다.
#[cfg(unix)]
pub(crate) type EntryId = (u64, u64);
#[cfg(not(unix))]
pub(crate) type EntryId = std::path::PathBuf;

/// 링크는 따라가지 않고 링크 자체를 식별한다. 항목이 없으면 None.
pub(crate) fn entry_identity(path: &std::path::Path) -> Option<EntryId> {
    let metadata = std::fs::symlink_metadata(path).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some((metadata.dev(), metadata.ino()))
    }
    #[cfg(not(unix))]
    {
        if metadata.file_type().is_symlink() {
            Some(path.to_path_buf())
        } else {
            path.canonicalize().ok()
        }
    }
}
