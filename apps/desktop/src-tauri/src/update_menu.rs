//! Native update entry point and fixed-origin release links.
use tauri::{
    menu::{Menu, MenuItem, MenuItemKind},
    AppHandle, Emitter, Manager,
};

const CHECK: &str = "check-for-updates";

pub fn build(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    // Tauri populates About from bundle.copyright on each platform.
    let menu = Menu::default(app)?;
    if cfg!(debug_assertions) || tauri::is_dev() {
        return Ok(menu);
    }
    let check = MenuItem::with_id(app, CHECK, "Check for Updates…", false, None::<&str>)?;
    #[cfg(target_os = "macos")]
    let parent = menu.items()?.into_iter().next();
    #[cfg(not(target_os = "macos"))]
    let parent = menu.get(tauri::menu::HELP_SUBMENU_ID);
    if let Some(MenuItemKind::Submenu(submenu)) = parent {
        submenu.insert(&check, 1)?;
        app.manage(check);
    }
    Ok(menu)
}

pub fn handle(app: &AppHandle, event: tauri::menu::MenuEvent) {
    if event.id().as_ref() == CHECK {
        let _ = app.emit(CHECK, ());
    }
}

#[tauri::command]
pub fn update_menu_locale(app: AppHandle, russian: bool) {
    if let Some(item) = app.try_state::<MenuItem<tauri::Wry>>() {
        // AppImage environment state becomes available only after menu construction.
        let _ = item.set_enabled(super::updates::enabled(&app));
        let _ = item.set_text(if russian {
            "Проверить обновления…"
        } else {
            "Check for Updates…"
        });
    }
}

fn release_url(version: Option<&str>) -> Option<String> {
    let path = match version {
        None => "latest".to_owned(),
        Some(raw) => {
            let v = semver::Version::parse(raw).ok()?;
            if !v.pre.is_empty() || !v.build.is_empty() {
                return None;
            }
            format!("tag/v{v}")
        }
    };
    Some(format!(
        "https://github.com/stt-development/something-to-tell/releases/{path}"
    ))
}

#[tauri::command]
pub fn open_release_notes(version: Option<String>) -> Result<(), ()> {
    let url = release_url(version.as_deref()).ok_or(())?;
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(windows)]
    let opener = "explorer.exe";
    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    let mut child = std::process::Command::new(opener)
        .arg(url)
        .spawn()
        .map_err(|_| ())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_stable_github_releases_can_open() {
        assert!(release_url(Some("0.2.2")).unwrap().ends_with("/tag/v0.2.2"));
        assert!(release_url(None).unwrap().ends_with("/latest"));
        for bad in [
            "../../../",
            "https://example.com",
            "0.2.2+local",
            "0.2.2-rc.1",
        ] {
            assert!(release_url(Some(bad)).is_none());
        }
    }
}
