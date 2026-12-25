mod app_menu;
mod app_menu_events;
mod commands;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 이전 포터블 업데이트에서 남은 실행 파일 백업을 정리한다.
    commands::system::update::cleanup_replaced_executable();

    let builder = tauri::Builder::default();

    // E2E 빌드에서만 WebDriver 서버 플러그인을 등록한다.
    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .manage(commands::file_watch_commands::FileWatcherState::default())
        .manage(commands::fs::metadata::DirSizeScanState::default())
        .menu(app_menu::build_app_menu)
        .on_menu_event(|app, event| app_menu_events::handle_menu_event(app, event.id().as_ref()))
        .manage(commands::jobs::JobEngineState::default())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            use tauri_plugin_window_state::{StateFlags, WindowExt};
            if let Some(window) = app.get_webview_window("main") {
                let flags = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;
                let _ = window.restore_state(flags);
            }
            Ok(())
        })
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::system::drives::get_drives,
            commands::system::drives::eject_drive,
            commands::system::paths::get_home_dir,
            commands::system::paths::resolve_path,
            commands::system::paths::get_available_space,
            commands::system::launch::open_in_terminal,
            commands::system::launch::open_in_editor,
            commands::system::launch::open_file,
            commands::system::launch::run_shell_command,
            commands::system::update::apply_self_update,
            commands::system::menu::quit_app,
            commands::system::context_menu::show_context_menu,
            commands::system::menu::set_show_hidden_menu_checked,
            commands::system::menu::set_theme_menu_selection,
            commands::system::menu::set_view_mode_menu_selection,
            commands::fs::metadata::list_directory,
            commands::fs::operations::create_directory,
            commands::fs::operations::rename::create_file,
            commands::fs::operations::delete::delete_files,
            commands::fs::operations::rename::rename_file,
            commands::fs::operations::attributes::get_file_attributes,
            commands::fs::operations::attributes::set_file_attributes,
            commands::fs::operations::rename::apply_batch_rename,
            commands::fs::operations::copy::copy_files,
            commands::fs::operations::move_ops::move_files,
            commands::fs::operations::copy::check_copy_conflicts,
            commands::fs::operations::copy_space::check_transfer_space,
            commands::fs::archive::extract_zip,
            commands::fs::archive::extract_zip_entries,
            commands::fs::archive::create_zip,
            commands::fs::archive::create_zip_from_paths,
            commands::fs::archive::cancel_zip_operation,
            commands::fs::archive::preview_zip_archive,
            commands::jobs::commands::submit_job,
            commands::jobs::commands::list_jobs,
            commands::jobs::commands::cancel_job,
            commands::jobs::commands::retry_job,
            commands::jobs::commands::clear_finished_jobs,
            commands::fs::checksum::compute_checksums,
            commands::fs::checksum::cancel_checksum,
            commands::fs::checksum::verify_checksum_file,
            commands::fs::duplicates::find_duplicate_files,
            commands::fs::duplicates::cancel_find_duplicates,
            commands::fs::metadata::read_file_content,
            commands::fs::metadata::read_file_binary,
            commands::fs::metadata::preview_sqlite_database,
            commands::search_commands::search_files,
            commands::search_commands::cancel_search,
            commands::fs::metadata::classify_storage_paths,
            commands::fs::metadata::estimate_dir_size,
            commands::fs::metadata::scan_dir_size,
            commands::fs::metadata::cancel_dir_size_scan,
            commands::fs::metadata::load_dir_size_cache,
            commands::fs::metadata::upsert_dir_size_cache_entries,
            commands::fs::metadata::delete_dir_size_cache_entries,
            commands::drag_commands::write_files_to_pasteboard,
            commands::git_commands::get_git_status,
            commands::sync_commands::compare_directories,
            commands::sync_commands::copy_sync_file,
            commands::file_watch_commands::sync_watched_directories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
