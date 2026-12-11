#[cfg(any(target_os = "windows", test))]
use super::super::super::path_display::path_to_display_string;
use std::path::Path;
use std::process::Command;

pub(super) fn open_file_with_default_app(path: &Path) -> Result<(), String> {
    let resolved_path = if path.exists() {
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
    } else {
        return Err(format!("{} does not exist", path.display()));
    };

    #[cfg(target_os = "macos")]
    {
        let is_dmg = resolved_path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("dmg"));

        let output = if is_dmg {
            Command::new("hdiutil")
                .args(["attach", "-autoopen"])
                .arg(&resolved_path)
                .output()
                .map_err(|error| error.to_string())?
        } else {
            Command::new("open")
                .arg(&resolved_path)
                .output()
                .map_err(|error| error.to_string())?
        };

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() {
                stderr
            } else if !stdout.is_empty() {
                stdout
            } else if is_dmg {
                format!("Failed to mount disk image {}", resolved_path.display())
            } else {
                format!("Failed to open {}", resolved_path.display())
            };

            return Err(detail);
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        // 이름의 `&` 등이 명령 구분자가 되지 않게 raw_arg로 직접 따옴표를 감싼다.
        Command::new("cmd")
            .arg("/C")
            .raw_arg(cmd_start_argument(&resolved_path))
            .status()
            .map_err(|error| error.to_string())
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err(format!("Failed to open {}", resolved_path.display()))
                }
            })?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&resolved_path)
            .status()
            .map_err(|error| error.to_string())
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err(format!("Failed to open {}", resolved_path.display()))
                }
            })?;
    }

    Ok(())
}

// start의 첫 인자는 창 제목으로 해석되므로 빈 문자열을 넣는다.
/// `cmd /C start "" "<경로>"`의 `/C` 뒤 부분. Windows 파일 이름에는 `"`가 없어 따옴표를 벗어날 수 없다.
#[cfg(any(target_os = "windows", test))]
fn cmd_start_argument(path: &Path) -> String {
    format!("start \"\" \"{}\"", path_to_display_string(path))
}

#[cfg(test)]
mod tests {
    use super::cmd_start_argument;
    use std::path::Path;

    #[test]
    fn cmd_start_argument_quotes_names_with_cmd_metacharacters() {
        for (path, expected) in [
            (r"C:\a&calc.txt", r#"start "" "C:\a&calc.txt""#),
            (
                r"\\?\C:\a b\x^(1)|y.txt",
                r#"start "" "C:\a b\x^(1)|y.txt""#,
            ),
            (r"\\?\UNC\srv\share\a&b", r#"start "" "\\srv\share\a&b""#),
        ] {
            assert_eq!(cmd_start_argument(Path::new(path)), expected);
        }
    }
}
