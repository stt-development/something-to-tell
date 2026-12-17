//! Native-only discovery. The webview can request a check, never supply a URL or bytes.
use base64::{engine::general_purpose::STANDARD, Engine};
use semver::Version;
use serde::Serialize;
use serde_json::Value;
use std::{future::Future, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::oneshot;

const FEED: &str =
    "https://github.com/stt-development/something-to-tell/releases/latest/download/latest.json";
const RELEASES: &str = "https://github.com/stt-development/something-to-tell/releases/download";
const TARGETS: [(&str, &str); 3] = [
    ("linux-x86_64", "linux.AppImage"),
    ("darwin-aarch64", "macos.app.tar.gz"),
    ("windows-x86_64", "windows.exe"),
];

fn target() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("linux-x86_64"),
        ("macos", "aarch64") => Some("darwin-aarch64"),
        ("windows", "x86_64") => Some("windows-x86_64"),
        _ => None,
    }
}

fn enabled(app: &AppHandle) -> bool {
    #[cfg(target_os = "linux")]
    if app.env().appimage.is_none() {
        return false;
    }
    !cfg!(debug_assertions)
        && !tauri::is_dev()
        && target().is_some()
        && std::env::var_os("STT_RUNTIME_URL").is_none()
        && app.config().plugins.0.get("updater").is_some_and(|c| {
            c["requireSignedVersion"] == true && c["pubkey"].as_str().is_some_and(|k| !k.is_empty())
        })
}

// Match raw strings, not normalized URLs. Do not accept per-platform overrides.
fn allowed(raw: &Value, current: &Version, target: &str) -> bool {
    let Some(version) = raw["version"].as_str().and_then(|v| Version::parse(v).ok()) else {
        return false;
    };
    if version <= *current
        || !version.pre.is_empty()
        || !version.build.is_empty()
        || !TARGETS.iter().any(|(key, _)| *key == target)
        || raw["platforms"].as_object().map(|p| p.len()) != Some(TARGETS.len())
        || raw.get("url").is_some()
        || raw.get("signature").is_some()
    {
        return false;
    }
    TARGETS.iter().all(|(key, suffix)| {
        let asset = &raw["platforms"][key];
        let name = format!("SomethingToTellEngine-{version}-{suffix}");
        asset["url"] == format!("{RELEASES}/v{version}/{name}")
            && asset["signature"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())
    })
}

// Only trust the file field after Update::download has authenticated the comment.
fn matches_filename(update: &Update) -> bool {
    let Some(name) = update
        .download_url
        .path_segments()
        .and_then(|mut segments| segments.next_back())
    else {
        return false;
    };
    let Ok(bytes) = STANDARD.decode(update.signature.trim()) else {
        return false;
    };
    let Ok(signature) = std::str::from_utf8(&bytes) else {
        return false;
    };
    signature
        .lines()
        .nth(2)
        .and_then(|line| line.strip_prefix("trusted comment: "))
        .and_then(|line| line.split('\t').find_map(|s| s.strip_prefix("file:")))
        == Some(name)
}

#[derive(Clone, Copy, Default, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    #[default]
    Idle,
    Disabled,
    Checking,
    Current,
    Available,
    Downloading,
    Ready,
    Installing,
    Failed,
    Offline,
    Invalid,
    Cancelled,
}

#[derive(Clone, Default, Serialize)]
pub(crate) struct Status {
    phase: Phase,
    version: Option<String>,
    notes: Option<String>,
    received: u64,
    total: Option<u64>,
}

#[derive(Default)]
struct Flight {
    status: Status,
    cancel: Option<oneshot::Sender<()>>,
    // Keep only verified bytes in memory, never resume a stale package on launch.
    package: Option<(Update, Vec<u8>)>,
}

impl Flight {
    fn begin(&mut self) -> Option<oneshot::Receiver<()>> {
        if matches!(
            self.status.phase,
            Phase::Checking | Phase::Downloading | Phase::Installing
        ) || self.cancel.is_some()
            || self.package.is_some()
        {
            return None;
        }
        let (send, recv) = oneshot::channel();
        self.cancel = Some(send);
        self.status = Status {
            phase: Phase::Checking,
            ..Default::default()
        };
        Some(recv)
    }
    fn cancel(&mut self) {
        if let Some(send) = self.cancel.take() {
            let _ = send.send(());
            // Stay busy until the cancelled future has dropped its download.
        }
    }
}

#[derive(Default)]
pub(crate) struct Coordinator(Mutex<Flight>);

#[tauri::command]
pub(crate) fn update_status(app: AppHandle, state: State<'_, Coordinator>) -> Status {
    if enabled(&app) {
        if let Ok(flight) = state.0.lock() {
            return flight.status.clone();
        }
    }
    Status {
        phase: Phase::Disabled,
        ..Default::default()
    }
}

#[tauri::command]
pub(crate) fn cancel_update(state: State<'_, Coordinator>) {
    if let Ok(mut flight) = state.0.lock() {
        flight.cancel();
    }
}

async fn bounded<T>(
    cancel: oneshot::Receiver<()>,
    wait: Duration,
    work: impl Future<Output = T>,
) -> Result<T, Phase> {
    tokio::select! {
        biased;
        _=cancel=>Err(Phase::Cancelled),
        result=tokio::time::timeout(wait,work)=>result.map_err(|_|Phase::Offline)
    }
}

fn failure(error: tauri_plugin_updater::Error) -> Phase {
    use tauri_plugin_updater::Error;
    match error {
        Error::Reqwest(_) | Error::Network(_) => Phase::Offline,
        _ => Phase::Invalid,
    }
}

async fn discover(
    app: &AppHandle,
    download: bool,
    state: &Coordinator,
) -> Result<(Update, Vec<u8>), Phase> {
    let key = target().ok_or(Phase::Disabled)?;
    let updater = app
        .updater_builder()
        .target(key)
        .endpoints(vec![FEED.parse().map_err(|_| Phase::Invalid)?])
        .map_err(|_| Phase::Invalid)?
        .configure_client(|client| client.https_only(true))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| Phase::Invalid)?;
    let mut update = updater
        .check()
        .await
        .map_err(failure)?
        .ok_or(Phase::Current)?;
    if !allowed(&update.raw_json, &app.package_info().version, key)
        || update.raw_json["platforms"][key]["url"] != update.download_url.as_str()
        || update.raw_json["platforms"][key]["signature"] != update.signature
    {
        return Err(Phase::Invalid);
    }
    {
        let mut f = state.0.lock().map_err(|_| Phase::Invalid)?;
        f.status.version = Some(update.version.clone());
        f.status.notes = update.body.as_ref().map(|s| s.chars().take(4000).collect());
        if !download {
            return Err(Phase::Available);
        }
        f.status.phase = Phase::Downloading;
    }
    update.timeout = Some(Duration::from_secs(300));
    let bytes = update
        .download(
            |chunk, total| {
                if let Ok(mut f) = state.0.lock() {
                    f.status.received += chunk as u64;
                    f.status.total = total;
                }
            },
            || {},
        )
        .await
        .map_err(failure)?;
    if !matches_filename(&update) {
        return Err(Phase::Invalid);
    }
    Ok((update, bytes))
}

#[tauri::command]
pub(crate) async fn check_update(app: AppHandle, download: bool) {
    let state = app.state::<Coordinator>();
    if !enabled(&app) {
        return;
    }
    let Some(cancel) = state.0.lock().ok().and_then(|mut f| f.begin()) else {
        return;
    };
    let result = bounded(
        cancel,
        Duration::from_secs(320),
        discover(&app, download, &state),
    )
    .await;
    if let Ok(mut f) = state.0.lock() {
        if f.cancel.take().is_none() {
            f.status.phase = Phase::Cancelled;
            return;
        }
        match result.and_then(|r| r) {
            Ok(package) => {
                f.package = Some(package);
                f.status.phase = Phase::Ready;
            }
            Err(phase) => f.status.phase = phase,
        }
    };
}

/// Serialize installation with native close and supervisor start. No user-supplied
/// arguments reach the installer. NSIS exits on success; other targets restart here.
#[tauri::command]
pub(crate) async fn install_update(app: AppHandle) -> Result<(), &'static str> {
    if !enabled(&app) {
        return Err("disabled");
    }
    tauri::async_runtime::spawn_blocking(move || {
        let close = app.state::<crate::close_requests::DesktopCloseRequests>();
        if !close.lock().map_err(|_| "busy")?.reserve(true) {
            return Err("busy");
        }
        let result = handoff(&app);
        close
            .lock()
            .map_err(|_| "unavailable")?
            .finish_update(result.is_ok());
        result?;
        app.restart()
    })
    .await
    .map_err(|_| "unavailable")?
}

fn handoff(app: &AppHandle) -> Result<(), &'static str> {
    let state = app.state::<Coordinator>();
    let owner = app.state::<crate::runtime_commands::DesktopRuntime>();
    let mut runtime = owner.try_lock().map_err(|_| "busy")?;
    let (update, bytes) = {
        let mut f = state.0.lock().map_err(|_| "busy")?;
        if f.status.phase != Phase::Ready {
            return Err("busy");
        }
        let package = f.package.take().ok_or("busy")?;
        f.status.phase = Phase::Installing;
        package
    };
    let result = runtime
        .stop_for_update()
        .and_then(|_| update.install(&bytes).map_err(|_| "unavailable"));
    if let Err(error) = result {
        let mut f = state.0.lock().map_err(|_| "unavailable")?;
        if error == "busy" {
            f.package = Some((update, bytes));
            f.status.phase = Phase::Ready;
        } else {
            // The start screen reconnects explicitly; no repeated automatic install.
            f.status.phase = Phase::Failed;
        }
    }
    result
}

#[cfg(test)]
mod tests;
