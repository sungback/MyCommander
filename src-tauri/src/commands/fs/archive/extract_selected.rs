// ZIP에서 고른 항목만 새 폴더에 푼다. 외부 도구 없이 내장 해제만 써서 기존 파일을 덮어쓰지 않는다.
use super::paths::{decode_zip_entry_name, get_unique_extraction_dir_in, safe_enclosed_path};
use serde::Deserialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// 미리보기 목록에서 고른 항목. `index`는 ZIP 안의 순번(미리보기 entries의 위치),
/// `path`는 그때 보인 이름이며 ZIP이 바뀌어 순번이 다른 항목을 가리키는지 확인하는 데 쓴다.
#[derive(Debug, Clone, Deserialize)]
pub struct ZipEntrySelection {
    pub index: usize,
    pub path: String,
}

struct PlannedEntry {
    index: usize,
    name: String,
    relative: PathBuf,
    is_dir: bool,
    #[cfg(unix)]
    mode: Option<u32>,
}

/// 선택 항목을 `target_dir` 아래의 새 폴더(압축 파일 이름)에 ZIP 안 구조대로 풀고 그 경로를 돌려준다.
/// 실패하면 새로 만든 폴더만 지운다.
pub(crate) fn extract_selected_zip_entries(
    path: &str,
    target_dir: &str,
    selections: &[ZipEntrySelection],
) -> Result<String, String> {
    let archive_path = Path::new(path);
    if !archive_path.is_file() {
        return Err(format!("{path} is not a file"));
    }
    let parent_dir = Path::new(target_dir);
    if !parent_dir.is_dir() {
        return Err(format!("{target_dir} is not a directory"));
    }
    if selections.is_empty() {
        return Err("No archive entries selected".to_string());
    }

    let file = fs::File::open(archive_path).map_err(|e| e.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Failed to open archive: {e}"))?;

    // 전체 해제와 같이, 고르지 않은 항목이라도 위험한 경로가 있으면 압축 전체를 거부한다.
    for i in 0..archive.len() {
        let entry = archive
            .by_index_raw(i)
            .map_err(|e| format!("Failed to read archive entry #{i}: {e}"))?;
        let name = decode_zip_entry_name(entry.name_raw(), entry.name());
        if safe_enclosed_path(&name).is_none() {
            return Err(format!("Archive contains unsafe path entry: {name}"));
        }
    }

    // 폴더를 만들기 전에 선택 항목을 모두 확인한다.
    let mut planned = Vec::with_capacity(selections.len());
    for selection in selections {
        let entry = archive
            .by_index_raw(selection.index)
            .map_err(|e| format!("Failed to read archive entry #{}: {e}", selection.index))?;
        let name = decode_zip_entry_name(entry.name_raw(), entry.name());
        if name != selection.path {
            return Err("Archive changed since it was previewed. Open it again.".to_string());
        }
        // 링크를 일반 파일로 잘못 쓰지 않도록 거부한다.
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170_000 == 0o120_000)
        {
            return Err(format!(
                "Symbolic links cannot be extracted individually: {name}"
            ));
        }
        let relative = safe_enclosed_path(&name)
            .ok_or_else(|| format!("Archive contains unsafe path entry: {name}"))?;
        planned.push(PlannedEntry {
            index: selection.index,
            is_dir: entry.is_dir() || name.ends_with('/') || name.ends_with('\\'),
            #[cfg(unix)]
            mode: entry.unix_mode(),
            relative,
            name,
        });
    }

    let stem = archive_path
        .file_stem()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("Archive");
    let output_dir = get_unique_extraction_dir_in(parent_dir, stem)?;
    // create_dir는 이미 있으면 실패하므로, 아래 정리는 이 호출이 만든 폴더에만 적용된다.
    fs::create_dir(&output_dir)
        .map_err(|e| format!("Failed to create directory {}: {e}", output_dir.display()))?;

    let written = write_entries(&mut archive, &output_dir, &planned);
    #[cfg(target_os = "macos")]
    let written = written.and_then(|()| copy_quarantine(archive_path, &output_dir));
    if let Err(error) = written {
        let _ = fs::remove_dir_all(&output_dir);
        return Err(error);
    }

    Ok(output_dir.to_string_lossy().to_string())
}

// 내려받은 압축에서 푼 파일도 Gatekeeper 검사를 받도록 quarantine 속성을 물려준다.
#[cfg(target_os = "macos")]
fn copy_quarantine(archive_path: &Path, output_dir: &Path) -> Result<(), String> {
    use std::process::Command;
    const ATTRIBUTE: &str = "com.apple.quarantine";

    let source = Command::new("/usr/bin/xattr")
        .args(["-p", ATTRIBUTE])
        .arg(archive_path)
        .output()
        .map_err(|e| format!("Failed to read quarantine attribute: {e}"))?;
    // 속성이 없는 압축(직접 만든 파일 등)은 그대로 둔다.
    if !source.status.success() {
        return Ok(());
    }

    let value = String::from_utf8_lossy(&source.stdout);
    let applied = Command::new("/usr/bin/xattr")
        .args(["-r", "-w", ATTRIBUTE, value.trim_end()])
        .arg(output_dir)
        .status()
        .map_err(|e| format!("Failed to set quarantine attribute: {e}"))?;
    if !applied.success() {
        return Err("Failed to set quarantine attribute on extracted files".to_string());
    }
    Ok(())
}

fn write_entries(
    archive: &mut zip::ZipArchive<fs::File>,
    output_dir: &Path,
    planned: &[PlannedEntry],
) -> Result<(), String> {
    for item in planned {
        let outpath = output_dir.join(&item.relative);
        if item.is_dir {
            fs::create_dir_all(&outpath)
                .map_err(|e| format!("Failed to create directory {}: {e}", outpath.display()))?;
        } else {
            if let Some(parent) = outpath.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
            }
            let mut entry = archive
                .by_index(item.index)
                .map_err(|e| format!("Failed to read archive entry {}: {e}", item.name))?;
            // 이름이 겹치는 항목(대소문자·NFC/NFD 차이 포함)은 덮어쓰지 않고 실패한다.
            let mut outfile = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&outpath)
                .map_err(|e| format!("Failed to create file {}: {e}", outpath.display()))?;
            io::copy(&mut entry, &mut outfile)
                .map_err(|e| format!("Failed to write file {}: {e}", outpath.display()))?;
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Some(mode) = item.mode {
                // 소유자 권한은 남겨 하위 항목을 쓰거나 결과를 지울 수 있게 한다.
                let owner = if item.is_dir { 0o700 } else { 0o600 };
                let _ = fs::set_permissions(
                    &outpath,
                    fs::Permissions::from_mode((mode & 0o777) | owner),
                );
            }
        }
    }

    Ok(())
}
