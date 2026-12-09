use super::*;
use std::path::{Path, PathBuf};

#[test]
fn parse_team_identifier_reads_team_and_rejects_unsigned() {
    assert_eq!(
        parse_team_identifier("Identifier=com.x\nTeamIdentifier=6T338B4T7M\nSealed Resources"),
        Some("6T338B4T7M".to_string())
    );
    assert_eq!(parse_team_identifier("TeamIdentifier=not set"), None);
    assert_eq!(parse_team_identifier("TeamIdentifier=ABC\" or true"), None);
    assert_eq!(parse_team_identifier("TeamIdentifier=6t338b4t7m"), None);
    assert_eq!(parse_team_identifier("Identifier=com.x"), None);
}

#[cfg(target_os = "macos")]
#[test]
fn admin_swap_script_escapes_quotes_in_paths() {
    let script = build_admin_swap_script(
        Path::new("/Applications/Bob's \"Tools\"/MyCommander.app"),
        Path::new("/Applications/Bob's \"Tools\"/MyCommander.app.old.1"),
        Path::new("/tmp/x/MyCommander.app"),
    );

    // 셸: ' -> '\'' , AppleScript: \ -> \\ , " -> \"
    assert!(script.contains(r#"Bob'\\''s \"Tools\""#));
    assert!(script.starts_with("do shell script \"mv '/Applications/"));
    assert!(script.ends_with("\" with administrator privileges"));
}

#[test]
fn test_find_app_bundle() {
    let exe_inside_app = Path::new("/Applications/MyCommander.app/Contents/MacOS/mycommander");
    assert_eq!(
        find_app_bundle(exe_inside_app),
        Some(PathBuf::from("/Applications/MyCommander.app"))
    );

    let exe_outside = Path::new("/target/debug/mycommander");
    assert_eq!(find_app_bundle(exe_outside), None);
}

#[test]
fn portable_location_requires_no_uninstaller_and_unprotected_folder() {
    let program_files = vec![PathBuf::from(r"C:\Program Files")];

    assert!(is_portable_exe_location(
        Path::new(r"D:\Tools\MyCommander"),
        false,
        &program_files
    ));
    assert!(!is_portable_exe_location(
        Path::new(r"C:\Users\sam\AppData\Local\MyCommander"),
        true,
        &program_files
    ));
    assert!(!is_portable_exe_location(
        Path::new(r"c:\program files\MyCommander"),
        false,
        &program_files
    ));
    assert!(!is_portable_exe_location(
        Path::new(r"C:\code\MyCommander\src-tauri\target\release"),
        false,
        &program_files
    ));
}

#[test]
fn executable_check_rejects_small_or_non_pe_downloads() {
    assert!(looks_like_windows_executable(2_000_000, b"MZ"));
    assert!(!looks_like_windows_executable(500, b"MZ"));
    assert!(!looks_like_windows_executable(2_000_000, b"<h"));
    assert!(!looks_like_windows_executable(2_000_000, b""));
}

#[test]
fn update_url_allows_only_release_assets_of_this_repository() {
    let base = "https://github.com/sungback/MyCommander/releases/download/v1.2.54";

    assert!(validate_update_url(
        &format!("{base}/MyCommander_1.2.54_x64-setup.exe"),
        &[".exe"]
    )
    .is_ok());
    assert!(validate_update_url(
        &format!("{base}/MyCommander_1.2.54_x64-portable.exe"),
        &["-portable.exe"]
    )
    .is_ok());
    assert!(validate_update_url(
        &format!("{base}/MyCommander_aarch64.app.tar.gz"),
        &[".tar.gz"]
    )
    .is_ok());
}

#[test]
fn update_url_rejects_other_hosts_repositories_and_tricks() {
    let rejected = [
        "http://github.com/sungback/MyCommander/releases/download/v1/a.exe",
        "https://evil.example.com/sungback/MyCommander/releases/download/v1/a.exe",
        "https://github.com.evil.example.com/sungback/MyCommander/releases/download/v1/a.exe",
        "https://github.com/other/MyCommander/releases/download/v1/a.exe",
        "https://github.com/sungback/MyCommander/archive/refs/heads/main.exe",
        "https://github.com/sungback/MyCommander/releases/download/../../../evil/a.exe",
        "https://github.com/sungback/MyCommander/releases/download/v1/%2e%2e/a.exe",
        "https://github.com/sungback/MyCommander/releases/download/v1/a.exe?x=1",
        "https://github.com/sungback/MyCommander/releases/download/v1/a.exe#frag",
        "https://github.com/sungback/MyCommander/releases/download/v1/a b.exe",
        "file:///C:/Windows/System32/cmd.exe",
    ];

    for url in rejected {
        assert!(
            validate_update_url(url, &[".exe"]).is_err(),
            "should reject: {url}"
        );
    }
}

#[test]
fn update_url_rejects_unexpected_file_types() {
    let url = "https://github.com/sungback/MyCommander/releases/download/v1/a.msi";

    assert!(validate_update_url(url, &[".exe"]).is_err());
    assert!(validate_update_url(
        "https://github.com/sungback/MyCommander/releases/download/v1/a-setup.exe",
        &["-portable.exe"]
    )
    .is_err());
}

#[test]
fn windows_installer_update_runs_passive_and_relaunches() {
    // 마법사 없이 진행 표시만 하고(/P), 업데이트 모드(/UPDATE)로 설치한 뒤 앱을 다시 실행한다(/R).
    assert_eq!(WINDOWS_INSTALLER_UPDATE_ARGS, ["/P", "/UPDATE", "/R"]);
}
