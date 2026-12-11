//! 지정 경로의 폴더를 새 터미널로 연다. 경로가 파일이면 부모 폴더를 연다.

use super::super::super::path_display::path_to_display_string;
use super::super::paths::resolve_existing_path;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Windows Terminal 인자. `.`은 current_dir를 뜻한다.
#[cfg(any(target_os = "windows", test))]
const WT_ARGUMENTS: [&str; 2] = ["-d", "."];

/// 플랫폼 기본 터미널을 작업 폴더와 함께 연다.
pub(super) fn open_in_terminal_for_path(path: &Path) -> Result<(), String> {
    let terminal_path = working_directory_for_path(path)?;

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "Terminal"])
            .arg(&terminal_path)
            .status()
            .map_err(|error| error.to_string())
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err(format!("Terminal exited with status {status}"))
                }
            })?;
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        const CREATE_NEW_CONSOLE: u32 = 0x00000010;
        // 폴더 이름의 `&`·`;`가 명령으로 해석되지 않게 경로는 인자가 아니라 current_dir로만 넘긴다.
        // Windows Terminal이 없으면 cmd.exe로 대체한다.
        if Command::new("wt.exe")
            .args(WT_ARGUMENTS)
            .current_dir(&terminal_path)
            .spawn()
            .is_err()
        {
            Command::new("cmd.exe")
                .arg("/K")
                .current_dir(&terminal_path)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map_err(|error| error.to_string())?;
        }
    }

    #[cfg(target_os = "linux")]
    {
        // 설치된 터미널이 배포판마다 달라 순서대로 시도하고, 처음 성공한 것에서 멈춘다.
        let terminal_commands: [(&str, &[&str]); 3] = [
            ("x-terminal-emulator", &["--working-directory"]),
            ("gnome-terminal", &["--working-directory"]),
            ("konsole", &["--workdir"]),
        ];

        let mut opened = false;
        for (program, args) in terminal_commands {
            if let Ok(status) = Command::new(program)
                .args(args)
                .arg(&terminal_path)
                .status()
            {
                if status.success() {
                    opened = true;
                    break;
                }
            }
        }

        if !opened {
            return Err("Could not launch a terminal application".to_string());
        }
    }

    Ok(())
}

/// 존재하는 경로로 해석한 뒤 폴더면 그대로, 파일이면 부모 폴더를 돌려준다.
pub(super) fn working_directory_for_path(path: &Path) -> Result<PathBuf, String> {
    let resolved_path = resolve_existing_path(path)?;
    let directory = if resolved_path.is_dir() {
        resolved_path
    } else {
        resolved_path
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| format!("Could not find parent directory for {}", path.display()))?
    };

    // Windows canonicalize는 `\\?\C:\...` 형식을 돌려주는데, CMD는 이 경로로 `cd`하지 못한다.
    Ok(PathBuf::from(path_to_display_string(&directory)))
}

#[cfg(test)]
mod tests {
    use super::{working_directory_for_path, WT_ARGUMENTS};

    #[test]
    fn windows_terminal_arguments_never_carry_the_directory_name() {
        assert_eq!(WT_ARGUMENTS, ["-d", "."]);
    }

    #[test]
    fn working_directory_has_no_windows_extended_prefix() {
        let directory =
            std::env::temp_dir().join(format!("mycommander_terminal_{}", std::process::id()));
        std::fs::create_dir_all(&directory).expect("create temp dir");
        let file_path = directory.join("note.txt");
        std::fs::write(&file_path, "x").expect("write file");

        for path in [directory.as_path(), file_path.as_path()] {
            let working_directory = working_directory_for_path(path).expect("working directory");
            assert!(!working_directory.to_string_lossy().starts_with(r"\\?\"));
            assert_eq!(
                working_directory.canonicalize().expect("canonicalize"),
                directory.canonicalize().expect("canonicalize")
            );
        }

        std::fs::remove_dir_all(&directory).expect("remove temp dir");
    }
}
