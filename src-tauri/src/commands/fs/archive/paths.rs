// ZIP 작업용 경로 도우미: 겹치지 않는 이름 생성, 항목 이름 디코딩, 경로 탈출 검사.
use std::path::{Path, PathBuf};

pub(crate) fn validate_zip_source_directory(path: &str) -> Result<PathBuf, String> {
    let source_dir = PathBuf::from(path);
    if !source_dir.is_dir() {
        return Err(format!("{path} is not a directory"));
    }

    Ok(source_dir)
}

// 기존 파일·폴더를 덮어쓰지 않도록 "이름", "이름 2", "이름 3"... 순으로 비어 있는 경로를 고른다.
// (get_unique_archive_path 계열도 같은 방식)
pub(crate) fn get_unique_extraction_dir(archive_path: &Path) -> Result<PathBuf, String> {
    let parent_dir = archive_path.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            archive_path.display()
        )
    })?;
    let stem = archive_path
        .file_stem()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("Archive");

    get_unique_extraction_dir_in(parent_dir, stem)
}

/// `parent_dir` 안에서 아직 없는 해제 폴더 경로를 고른다.
pub(crate) fn get_unique_extraction_dir_in(
    parent_dir: &Path,
    stem: &str,
) -> Result<PathBuf, String> {
    let initial_target = parent_dir.join(stem);
    if !initial_target.exists() {
        return Ok(initial_target);
    }

    for suffix in 2.. {
        let candidate = parent_dir.join(format!("{stem} {suffix}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(format!(
        "Could not find a unique extraction directory for {stem} in {}",
        parent_dir.display()
    ))
}

pub(crate) fn get_unique_archive_path(source_dir: &Path) -> Result<PathBuf, String> {
    let parent_dir = source_dir.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            source_dir.display()
        )
    })?;
    let stem = source_dir
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("Archive");

    let initial_target = parent_dir.join(format!("{stem}.zip"));
    if !initial_target.exists() {
        return Ok(initial_target);
    }

    for suffix in 2.. {
        let candidate = parent_dir.join(format!("{stem} {suffix}.zip"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(format!(
        "Could not find a unique archive path for {}",
        source_dir.display()
    ))
}

pub(crate) fn get_unique_archive_path_named(
    target_dir: &Path,
    stem: &str,
) -> Result<PathBuf, String> {
    let initial = target_dir.join(format!("{stem}.zip"));
    if !initial.exists() {
        return Ok(initial);
    }
    for suffix in 2.. {
        let candidate = target_dir.join(format!("{stem} {suffix}.zip"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(format!("Could not find a unique archive path for {stem}"))
}

// 압축 중에 쓰는 숨김 임시 경로(`.이름.zip.partial`). 완료 전의 불완전한 ZIP이 목록에 보이지 않게 한다.
pub(crate) fn get_hidden_temp_archive_path(archive_path: &Path) -> Result<PathBuf, String> {
    let parent_dir = archive_path.parent().ok_or_else(|| {
        format!(
            "Could not find parent directory for {}",
            archive_path.display()
        )
    })?;
    let file_name = archive_path
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("Archive.zip");

    let initial = parent_dir.join(format!(".{file_name}.partial"));
    if !initial.exists() {
        return Ok(initial);
    }

    for suffix in 2.. {
        let candidate = parent_dir.join(format!(".{file_name}.partial.{suffix}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(format!(
        "Could not find a temporary archive path for {}",
        archive_path.display()
    ))
}

/// ZIP 항목 이름을 UTF-8로 해석하고, 실패하면 EUC-KR(옛 한글 Windows 압축)로 시도한다. 둘 다 안 되면 zip 크레이트가 준 이름을 쓴다.
pub(crate) fn decode_zip_entry_name(raw: &[u8], fallback: &str) -> String {
    if let Ok(utf8_str) = std::str::from_utf8(raw) {
        return utf8_str.to_string();
    }

    let (decoded, _, malformed) = encoding_rs::EUC_KR.decode(raw);
    if !malformed {
        return decoded.into_owned();
    }

    fallback.to_string()
}

/// 항목 이름이 해제 폴더 밖을 가리키지 않을 때만 상대 경로로 돌려준다.
/// NUL 문자, 절대 경로·드라이브 접두사, 루트 위로 올라가는 `..`는 거부하고, 역슬래시는 `/`로 바꿔 검사한다.
pub(crate) fn safe_enclosed_path(decoded_name: &str) -> Option<PathBuf> {
    enclosed_path(decoded_name, cfg!(windows))
}

// `windows`를 인자로 받아 다른 OS에서도 Windows 규칙을 시험할 수 있게 한다.
fn enclosed_path(decoded_name: &str, windows: bool) -> Option<PathBuf> {
    if decoded_name.contains('\0') {
        return None;
    }

    let normalized = decoded_name.replace('\\', "/");
    let mut path = PathBuf::new();
    let mut depth = 0usize;

    for component in Path::new(&normalized).components() {
        match component {
            std::path::Component::Prefix(_) | std::path::Component::RootDir => return None,
            std::path::Component::ParentDir => depth = depth.checked_sub(1)?,
            std::path::Component::Normal(c) => {
                // Windows에서는 중간의 "C:x"를 push하면 기존 경로가 통째로 바뀌고, "a:b"는 숨은 스트림이 된다.
                if windows && c.to_string_lossy().contains(':') {
                    return None;
                }
                depth += 1;
                path.push(c);
            }
            std::path::Component::CurDir => (),
        }
    }

    // 실제 이름 구성 요소가 하나도 없으면(빈 이름, "." 등) 해제할 대상이 아니다.
    if depth == 0 {
        return None;
    }

    Some(path)
}

#[cfg(test)]
mod tests {
    use super::enclosed_path;

    #[test]
    fn rejects_colon_components_only_under_windows_rules() {
        for name in [
            "a/C:evil.txt",
            "a/C:../evil.txt",
            "a\\D:x",
            "file.txt:stream",
        ] {
            assert!(enclosed_path(name, true).is_none(), "{name}");
        }
        assert!(enclosed_path("logs/12:00.txt", false).is_some());
    }
}
