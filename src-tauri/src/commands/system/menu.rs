//! 네이티브 앱 메뉴의 체크 표시를 프런트엔드 상태에 맞춘다. 메뉴 항목 id는 메뉴 구성 쪽과 일치해야 한다.

#[tauri::command(rename_all = "snake_case")]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 프런트엔드의 숨김 파일 표시 설정에 맞춰 View 메뉴의 체크 상태를 갱신한다.
#[tauri::command(rename_all = "snake_case")]
pub fn set_show_hidden_menu_checked(app: tauri::AppHandle, checked: bool) -> Result<(), String> {
    let menu = app
        .menu()
        .ok_or_else(|| "Application menu is not available".to_string())?;

    let view_menu = menu
        .get("view")
        .and_then(|item| item.as_submenu().cloned())
        .ok_or_else(|| "View menu is not available".to_string())?;

    let show_hidden_item = view_menu
        .get("show_hidden_files")
        .and_then(|item| item.as_check_menuitem().cloned())
        .ok_or_else(|| "Show Hidden Files menu item is not available".to_string())?;

    show_hidden_item
        .set_checked(checked)
        .map_err(|error| error.to_string())?;

    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_theme_menu_selection(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    let menu = app
        .menu()
        .ok_or_else(|| "Application menu is not available".to_string())?;

    let view_menu = menu
        .get("view")
        .and_then(|item| item.as_submenu().cloned())
        .ok_or_else(|| "View menu is not available".to_string())?;

    let theme_menu = view_menu
        .get("theme")
        .and_then(|item| item.as_submenu().cloned())
        .ok_or_else(|| "Theme menu is not available".to_string())?;

    // 체크 항목으로 라디오 선택을 흉내 내므로 선택된 테마 하나만 true로 맞춘다.
    for (item_id, is_checked) in [
        ("theme_auto", theme == "auto"),
        ("theme_light", theme == "light"),
        ("theme_dark", theme == "dark"),
    ] {
        let item = theme_menu
            .get(item_id)
            .and_then(|menu_item| menu_item.as_check_menuitem().cloned())
            .ok_or_else(|| format!("{item_id} menu item is not available"))?;

        item.set_checked(is_checked)
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_view_mode_menu_selection(
    app: tauri::AppHandle,
    left_mode: String,
    right_mode: String,
) -> Result<(), String> {
    let menu = app
        .menu()
        .ok_or_else(|| "Application menu is not available".to_string())?;

    let view_menu = menu
        .get("view")
        .and_then(|item| item.as_submenu().cloned())
        .ok_or_else(|| "View menu is not available".to_string())?;

    for (item_id, is_checked) in [
        ("left_view_mode_brief", left_mode == "brief"),
        ("left_view_mode_detailed", left_mode == "detailed"),
        ("right_view_mode_brief", right_mode == "brief"),
        ("right_view_mode_detailed", right_mode == "detailed"),
    ] {
        let item = view_menu
            // 보기 모드 항목은 View 메뉴 바로 아래나 좌/우 패널 하위 메뉴 중 한 곳에 있을 수 있어 순서대로 찾는다.
            .get(item_id)
            .and_then(|menu_item| menu_item.as_check_menuitem().cloned())
            .or_else(|| {
                view_menu
                    .get("left_panel_view")
                    .and_then(|item| item.as_submenu().cloned())
                    .and_then(|submenu| submenu.get(item_id))
                    .and_then(|item| item.as_check_menuitem().cloned())
            })
            .or_else(|| {
                view_menu
                    .get("right_panel_view")
                    .and_then(|item| item.as_submenu().cloned())
                    .and_then(|submenu| submenu.get(item_id))
                    .and_then(|item| item.as_check_menuitem().cloned())
            })
            .ok_or_else(|| format!("{item_id} menu item is not available"))?;

        item.set_checked(is_checked)
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}
