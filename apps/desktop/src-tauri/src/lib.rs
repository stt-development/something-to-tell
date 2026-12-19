const DEFAULT_RUNTIME_URL: &str = "http://127.0.0.1:8719";
mod close_requests;
mod export_directory;
mod runtime_commands;
mod runtime_supervisor;
mod update_menu;
mod updates;
#[cfg(any(windows, test))]
mod update_cleanup;
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[tauri::command]
fn runtime_url() -> String {
    std::env::var("STT_RUNTIME_URL").unwrap_or_else(|_| DEFAULT_RUNTIME_URL.to_string())
}

#[tauri::command]
/// Opens the operating system folder picker without exposing filesystem access to web code.
fn pick_project_directory(
    initial_directory: Option<String>,
    state: tauri::State<'_, close_requests::DesktopCloseRequests>,
) -> Option<String> {
    pick_directory(initial_directory, state)
}

#[tauri::command]
/// Selects a transient export destination; the web layer does not retain the path.
fn pick_export_directory(
    initial_directory: Option<String>,
    state: tauri::State<'_, close_requests::DesktopCloseRequests>,
) -> Option<String> {
    pick_directory(initial_directory, state)
}

fn pick_directory(
    initial_directory: Option<String>,
    state: tauri::State<'_, close_requests::DesktopCloseRequests>,
) -> Option<String> {
    if !state.lock().ok()?.reserve(false) {
        return None;
    }
    let mut picker = rfd::FileDialog::new();
    if let Some(directory) = initial_directory.filter(|value| !value.trim().is_empty()) {
        picker = picker.set_directory(directory);
    }
    let selected = picker.pick_folder();
    state.lock().ok()?.finish_picker();
    selected.map(|path| path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    if !cfg!(debug_assertions) {
        update_cleanup::schedule();
    }
    tauri::Builder::default()
        .menu(update_menu::build)
        .on_menu_event(update_menu::handle)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Coordinator::default())
        .manage(close_requests::DesktopCloseRequests::default())
        .manage(Arc::new(Mutex::new(
            runtime_supervisor::RuntimeSupervisor::new(),
        )))
        .invoke_handler(tauri::generate_handler![
            runtime_url,
            update_menu::update_menu_locale,
            update_menu::open_release_notes,
            updates::update_status,
            updates::check_update,
            updates::cancel_update,
            updates::install_update,
            runtime_commands::start_bundled_runtime,
            runtime_commands::bundled_runtime_running,
            close_requests::native_close_request,
            close_requests::resolve_native_close,
            pick_project_directory,
            pick_export_directory,
            export_directory::open_export_directory
        ])
        .build(tauri::generate_context!())
        .expect("error while building Something To Tell Engine desktop shell")
        .run(|app, event| {
            match &event {
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::CloseRequested { api, .. },
                    ..
                } => {
                    let state = app.state::<close_requests::DesktopCloseRequests>();
                    if state
                        .lock()
                        .map(|mut state| state.prevent_exit())
                        .unwrap_or(true)
                    {
                        api.prevent_close();
                    }
                }
                tauri::RunEvent::ExitRequested { api, .. } => {
                    let state = app.state::<close_requests::DesktopCloseRequests>();
                    if state
                        .lock()
                        .map(|mut state| state.prevent_exit())
                        .unwrap_or(true)
                    {
                        api.prevent_exit();
                    }
                }
                _ => {}
            }
            if let tauri::RunEvent::Exit = event {
                let owner = app.state::<runtime_commands::DesktopRuntime>();
                if let Ok(mut runtime) = owner.lock() {
                    let _ = runtime.stop();
                };
            }
        });
}
