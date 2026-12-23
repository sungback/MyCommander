// 시스템 `zip` 명령으로 ZIP을 만든다. 취소와 진행률 이벤트를 지원한다.
use super::distribution::{is_excluded_name, zip_exclude_patterns};
use super::paths::{
    get_hidden_temp_archive_path, get_unique_archive_path, get_unique_archive_path_named,
    validate_zip_source_directory,
};
use super::portable_names::rewrite_with_portable_names;
use super::process::{remove_temp_archive, spawn_zip_stderr_collector, spawn_zip_stdout_collector};
use super::progress::{build_zip_canceled_message, build_zip_failure_details, emit_zip_progress};
use crate::commands::fs::shared::{validate_fs_path, validate_fs_paths};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

/// 폴더 내용물을 폴더 옆의 `<폴더명>.zip`으로 압축한다. 폴더 자체 이름은 아카이브 안에 넣지 않는다(`.` 기준).
pub(super) fn create_zip_archive(
    app: &tauri::AppHandle,
    path: &str,
    distribution: bool,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<String, String> {
    let source_dir = validate_zip_source_directory(path)?;
    let archive_path = get_unique_archive_path(&source_dir)?;
    let total_entries = count_zip_entries_for_directory_contents(&source_dir, distribution)?;

    create_zip_archive_with_zip_command(
        app,
        source_dir.clone(),
        archive_path,
        vec![".".to_string()],
        distribution,
        total_entries,
        cancel_flag,
    )
}

/// 선택한 경로들을 `target_dir`에 `archive_name`(비었으면 "Archive") ZIP으로 묶는다. 존재하지 않는 경로는 건너뛴다.
pub(super) fn create_zip_archive_from_paths(
    app: &tauri::AppHandle,
    paths: &[String],
    target_dir: &str,
    archive_name: &str,
    distribution: bool,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<String, String> {
    if paths.is_empty() {
        return Err("No paths provided".to_string());
    }

    // 압축 파일 경로는 zip의 작업 폴더와 무관해야 하므로 절대 경로만 받는다.
    validate_fs_paths(paths)?;
    validate_fs_path(target_dir)?;

    let target_dir_path = Path::new(target_dir);
    let stem = if archive_name.is_empty() {
        "Archive"
    } else {
        archive_name
    };
    let archive_path = get_unique_archive_path_named(target_dir_path, stem)?;
    let (working_dir, entry_names) = plan_zip_entries(paths)?;

    let total_entries =
        count_zip_entries_for_named_paths(&working_dir, &entry_names, distribution)?;

    create_zip_archive_with_zip_command(
        app,
        working_dir,
        archive_path,
        entry_names,
        distribution,
        total_entries,
        cancel_flag,
    )
}

// zip의 작업 폴더와 항목 상대 이름을 선택한 경로에서만 정한다. target_dir은 표시 경로일 수 있어 쓰지 않는다.
// 부모가 모두 같으면 그 폴더, 다르면 공통 상위 폴더를 기준으로 한다.
fn plan_zip_entries(paths: &[String]) -> Result<(PathBuf, Vec<String>), String> {
    // 깨진 링크도 링크로 담을 수 있으므로 symlink_metadata로 확인한다.
    let selected: Vec<&Path> = paths
        .iter()
        .map(Path::new)
        .filter(|path| fs::symlink_metadata(path).is_ok() && path.file_name().is_some())
        .collect();

    let mut working_dir: Option<PathBuf> = None;
    for parent in selected.iter().filter_map(|path| path.parent()) {
        working_dir = Some(match working_dir {
            None => parent.to_path_buf(),
            Some(common) => common
                .components()
                .zip(parent.components())
                .take_while(|(left, right)| left == right)
                .map(|(component, _)| component)
                .collect(),
        });
    }
    let working_dir = working_dir
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| "No valid paths to compress".to_string())?;

    let entry_names = selected
        .iter()
        .map(|path| {
            path.strip_prefix(&working_dir)
                .map(|name| name.to_string_lossy().to_string())
                .map_err(|e| e.to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;

    Ok((working_dir, entry_names))
}

fn zip_command(
    working_dir: &Path,
    temp_archive_arg: &str,
    entries: &[String],
    distribution: bool,
) -> std::process::Command {
    let mut command = std::process::Command::new("zip");
    command.current_dir(working_dir).args(["-r", "-1"]);
    // 폴더 안의 심볼릭 링크는 링크로 저장한다. 선택 항목 자체가 링크면 링크만 담겨 내용이 빠지므로 따라간다.
    #[cfg(unix)]
    if !entries.iter().any(|entry| {
        fs::symlink_metadata(working_dir.join(entry)).is_ok_and(|m| m.file_type().is_symlink())
    }) {
        command.arg("-y");
    }
    // `-x` 목록은 `@`에서 끝난다. 셸을 거치지 않으므로 패턴은 그대로 zip에 전달된다.
    if distribution {
        command.arg("-x").args(zip_exclude_patterns()).arg("@");
    }
    // `--` 뒤는 옵션이 아닌 항목 이름으로만 해석된다(이름이 `-`로 시작해도 안전).
    // current_dir 기준 상대 이름을 넘기므로 아카이브에 절대 경로가 들어가지 않는다.
    command.args([temp_archive_arg, "--"]).args(entries);
    command
}

// 배포용 압축에서는 빠지는 항목과 그 아래를 세지 않는다.
fn count_entries_below(dir: &Path, distribution: bool) -> Result<u64, String> {
    let mut total_entries = 0u64;

    for entry in walkdir::WalkDir::new(dir)
        .min_depth(1)
        .into_iter()
        .filter_entry(|entry| {
            !(distribution && is_excluded_name(&entry.file_name().to_string_lossy()))
        })
    {
        entry.map_err(|e| e.to_string())?;
        total_entries += 1;
    }

    Ok(total_entries)
}

// 진행률 분모용 항목 수. 0으로 나누지 않도록 최소 1로 맞춘다.
fn count_zip_entries_for_directory_contents(
    source_dir: &Path,
    distribution: bool,
) -> Result<u64, String> {
    Ok(count_entries_below(source_dir, distribution)?.max(1))
}

fn count_zip_entries_for_named_paths(
    working_dir: &Path,
    entry_names: &[String],
    distribution: bool,
) -> Result<u64, String> {
    let mut total_entries = 0u64;

    for entry_name in entry_names {
        if distribution
            && Path::new(entry_name)
                .components()
                .any(|part| is_excluded_name(&part.as_os_str().to_string_lossy()))
        {
            continue;
        }

        let path = working_dir.join(entry_name);
        // 선택한 링크는 따라가고, 깨진 링크는 한 항목으로 센다.
        let metadata = fs::metadata(&path)
            .or_else(|_| fs::symlink_metadata(&path))
            .map_err(|e| e.to_string())?;

        total_entries += 1;
        if metadata.is_dir() {
            total_entries += count_entries_below(&path, distribution)?;
        }
    }

    Ok(total_entries.max(1))
}

// 배포용 압축은 이름을 고친 사본으로 임시 파일을 바꾼다. 실패·취소하면 두 파일을 모두 지운다.
fn replace_with_portable_names(temp_path: &Path, cancel_flag: &AtomicBool) -> Result<(), String> {
    let rewritten_path = get_hidden_temp_archive_path(temp_path)?;
    let result = rewrite_with_portable_names(temp_path, &rewritten_path, cancel_flag)
        .and_then(|()| fs::rename(&rewritten_path, temp_path).map_err(|e| e.to_string()));

    if result.is_err() {
        remove_temp_archive(&rewritten_path);
        remove_temp_archive(temp_path);
    }
    result
}

// 임시 파일(.partial)에 먼저 만들고 성공했을 때만 최종 이름으로 rename한다.
// 취소·실패 시 임시 파일을 지워 불완전한 ZIP이 남지 않게 하기 위해서이다.
fn create_zip_archive_with_zip_command(
    app: &tauri::AppHandle,
    working_dir: PathBuf,
    archive_path: PathBuf,
    entries: Vec<String>,
    distribution: bool,
    total_entries: u64,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<String, String> {
    use std::process::Stdio;

    let temp_archive_path = get_hidden_temp_archive_path(&archive_path)?;
    let temp_archive_arg = temp_archive_path.to_string_lossy().to_string();

    let progress_counter = Arc::new(AtomicU64::new(0));
    emit_zip_progress(app, 0, total_entries, "Preparing...");

    let mut command = zip_command(&working_dir, &temp_archive_arg, &entries, distribution);
    command.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = command.spawn().map_err(|e| {
        format!(
            "Failed to start zip while creating archive at {}: {e}",
            archive_path.display()
        )
    })?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture zip stdout.".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture zip stderr.".to_string())?;

    let stdout_handle =
        spawn_zip_stdout_collector(stdout, app.clone(), progress_counter.clone(), total_entries);
    let stderr_handle = spawn_zip_stderr_collector(stderr);

    // zip은 별도 프로세스이므로 100ms마다 종료 여부와 취소 플래그를 확인한다.
    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            let stdout_lines = stdout_handle.join().unwrap_or_default();
            let stderr_lines = stderr_handle.join().unwrap_or_default();
            remove_temp_archive(&temp_archive_path);
            return Err(build_zip_canceled_message(&stdout_lines, &stderr_lines));
        }

        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => {
                let stdout_lines = stdout_handle.join().unwrap_or_default();
                let stderr_lines = stderr_handle.join().unwrap_or_default();

                if !status.success() {
                    remove_temp_archive(&temp_archive_path);
                    // zip의 종료 코드 12는 담을 것이 없다는 뜻이다. 모두 제외 대상일 때 생긴다.
                    if distribution && status.code() == Some(12) {
                        return Err(format!(
                            "Failed to create archive at {}. Every selected item is excluded from a distribution ZIP.",
                            archive_path.display()
                        ));
                    }
                    return Err(format!(
                        "Failed to create archive at {}. {}",
                        archive_path.display(),
                        build_zip_failure_details(status.code(), &stdout_lines, &stderr_lines)
                    ));
                }

                if distribution {
                    replace_with_portable_names(&temp_archive_path, cancel_flag)?;
                }

                emit_zip_progress(
                    app,
                    total_entries,
                    total_entries,
                    archive_path.to_string_lossy().as_ref(),
                );
                fs::rename(&temp_archive_path, &archive_path).map_err(|e| {
                    remove_temp_archive(&temp_archive_path);
                    format!(
                        "Failed to finalize archive at {}: {e}",
                        archive_path.display()
                    )
                })?;

                return Ok(archive_path.to_string_lossy().to_string());
            }
            None => std::thread::sleep(std::time::Duration::from_millis(100)),
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{count_zip_entries_for_named_paths, plan_zip_entries, zip_command};
    use std::fs;
    use std::io::Read;
    use std::path::{Path, PathBuf};

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "mycommander_zip_create_{name}_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn compress(selected: &[&Path], archive: &Path) -> zip::ZipArchive<fs::File> {
        compress_as(selected, archive, false)
    }

    fn compress_as(
        selected: &[&Path],
        archive: &Path,
        distribution: bool,
    ) -> zip::ZipArchive<fs::File> {
        let paths: Vec<String> = selected
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        let (working_dir, entries) = plan_zip_entries(&paths).unwrap();
        let output = zip_command(
            &working_dir,
            &archive.to_string_lossy(),
            &entries,
            distribution,
        )
        .output()
        .unwrap();
        assert!(output.status.success(), "{output:?}");
        zip::ZipArchive::new(fs::File::open(archive).unwrap()).unwrap()
    }

    fn read_entry(zip: &mut zip::ZipArchive<fs::File>, name: &str) -> String {
        let mut content = String::new();
        zip.by_name(name)
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        content
    }

    #[test]
    fn compresses_the_selected_file_not_a_same_named_file_in_the_target() {
        let tmp = temp_dir("same_name");
        for (dir, content) in [("source", "selected"), ("other", "decoy")] {
            fs::create_dir_all(tmp.join(dir)).unwrap();
            fs::write(tmp.join(dir).join("x.txt"), content).unwrap();
        }
        let link = tmp.join("link");
        std::os::unix::fs::symlink(tmp.join("other"), &link).unwrap();

        let mut zip = compress(&[&tmp.join("source/x.txt")], &link.join("out.zip"));

        assert_eq!(read_entry(&mut zip, "x.txt"), "selected");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn keeps_relative_names_when_selected_paths_have_different_parents() {
        let tmp = temp_dir("different_parents");
        for dir in ["root/one", "root/two", "out"] {
            fs::create_dir_all(tmp.join(dir)).unwrap();
        }
        fs::write(tmp.join("root/one/x.txt"), "1").unwrap();
        fs::write(tmp.join("root/two/x.txt"), "2").unwrap();

        let mut zip = compress(
            &[&tmp.join("root/one/x.txt"), &tmp.join("root/two/x.txt")],
            &tmp.join("out/out.zip"),
        );

        assert_eq!(read_entry(&mut zip, "one/x.txt"), "1");
        assert_eq!(read_entry(&mut zip, "two/x.txt"), "2");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn includes_contents_of_a_selected_symlink() {
        let tmp = temp_dir("selected-symlink");
        fs::write(tmp.join("real.txt"), "content").unwrap();
        std::os::unix::fs::symlink("real.txt", tmp.join("link.txt")).unwrap();

        let mut zip = compress(&[&tmp.join("link.txt")], &tmp.join("out.zip"));

        assert_eq!(read_entry(&mut zip, "link.txt"), "content");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn distribution_zip_leaves_out_caches_and_env_files_at_any_depth() {
        let tmp = temp_dir("distribution");
        let kept = ["lab/main.py", "lab/.env.example", "lab/sub/data.csv"];
        let dropped = [
            "lab/.DS_Store",
            "lab/.env",
            "lab/sub/.env.local",
            "lab/.env.test.local",
            "lab/._main.py",
            "lab/.git/config",
            "lab/.venv/pyvenv.cfg",
            "lab/sub/node_modules/pkg/index.js",
            "lab/sub/__pycache__/main.pyc",
            "lab/.ipynb_checkpoints/a.ipynb",
        ];
        for name in kept.iter().chain(&dropped) {
            let path = tmp.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }

        let zip = compress_as(&[&tmp.join("lab")], &tmp.join("out.zip"), true);
        let mut files: Vec<&str> = zip.file_names().filter(|n| !n.ends_with('/')).collect();
        files.sort_unstable();

        assert_eq!(
            files,
            ["lab/.env.example", "lab/main.py", "lab/sub/data.csv"]
        );
        // 진행률의 분모도 실제로 담는 항목 수와 같아야 한다.
        let counted = count_zip_entries_for_named_paths(&tmp, &["lab".to_string()], true).unwrap();
        assert_eq!(counted, zip.len() as u64);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn distribution_zip_leaves_out_excluded_items_that_were_selected_directly() {
        let tmp = temp_dir("distribution_selected");
        fs::write(tmp.join("main.py"), "x").unwrap();
        fs::write(tmp.join(".env"), "secret").unwrap();

        let zip = compress_as(
            &[&tmp.join("main.py"), &tmp.join(".env")],
            &tmp.join("out.zip"),
            true,
        );

        assert_eq!(zip.file_names().collect::<Vec<_>>(), ["main.py"]);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn stores_symlinks_as_links() {
        let tmp = temp_dir("symlink");
        fs::create_dir_all(tmp.join("dir")).unwrap();
        fs::write(tmp.join("outside.txt"), "outside").unwrap();
        std::os::unix::fs::symlink("../outside.txt", tmp.join("dir/link")).unwrap();

        let mut zip = compress(&[&tmp.join("dir")], &tmp.join("out.zip"));

        let mode = zip.by_name("dir/link").unwrap().unix_mode().unwrap();
        assert_eq!(mode & 0o170000, 0o120000);
        let _ = fs::remove_dir_all(&tmp);
    }
}
