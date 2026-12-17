use super::*;
use serde_json::json;

const LINUX: &str = "linux-x86_64";
// CLI 2.13.1 signed a disposable text fixture, not an executable. Key destroyed.
const PUBLIC:&str="dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEY4RjM0RjFFNjQ4MDQwOUIKUldTYlFJQmtIay96K0RiKzQ3OU54dVFNK0lzeHlkRWp0VUJQbkdtTmQzUmx6L05qZ09RenFCYlQK";
const SIGNATURE:&str="dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTYlFJQmtIay96K0hKdm55Nko0TFV5UVhyZ3JDUjZYYkFHcFU3UzBtWHRtd3pTVTUvUmRSOTdKalUwZUlTZVgyYklsVlUzaTk4bTlQelVJQlNTR2JSb0JjbW5GaGo2elFBPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NDQ5NDI1CWZpbGU6U29tZXRoaW5nVG9UZWxsRW5naW5lLTguMi4xLWxpbnV4LkFwcEltYWdlCXZlcnNpb246OC4yLjEKYzQzZDQ4ZXRrTWJYZTJkMUVBVk9rQi9ranBkMElkcFFFNS90ZEJzS0tNVU1WRFd2M3VlNnBMNEQ5bC8yMlZ0MzlRVTNlL3hSRkc2UGtzZVg3WEg4Q2c9PQo=";
const PAYLOAD: &[u8] = b"test fixture\n";

fn feed(version: &str) -> Value {
    let mut raw = json!({"version":version,"platforms":{}});
    for (key, suffix) in TARGETS {
        raw["platforms"][key] = json!({"signature":SIGNATURE,
          "url":format!("{RELEASES}/v{version}/SomethingToTellEngine-{version}-{suffix}")});
    }
    raw
}

#[test]
fn only_newer_complete_stable_releases() {
    let current = Version::new(1, 0, 0);
    for v in [
        "0.9.9",
        "1.0.0",
        "1.2",
        "v1.2.0",
        "2.0.0-beta.1",
        "1.0.1+local",
    ] {
        assert!(!allowed(&feed(v), &current, LINUX));
    }
    let mut raw = feed("8.2.1");
    assert!(allowed(&raw, &current, LINUX));
    assert!(!allowed(&raw, &current, "linux-arm"));
    raw["platforms"][LINUX]["url"] = json!("https://example.org/app");
    assert!(!allowed(&raw, &current, LINUX));
    let mut raw = feed("8.2.1");
    raw["platforms"]["darwin-aarch64"] = Value::Null;
    assert!(!allowed(&raw, &current, LINUX));
}

#[test]
fn signed_bytes_bind_version_and_platform() {
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    let config: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    assert_eq!(config["plugins"]["updater"]["requireSignedVersion"], true);
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), config["plugins"]["updater"].clone());
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().pubkey(PUBLIC).build())
        .build(context)
        .unwrap();
    let updater = app
        .updater_builder()
        .target(LINUX)
        .executable_path("runtime-path/app")
        .endpoints(vec![FEED.parse().unwrap()])
        .unwrap()
        .build()
        .unwrap();
    let update = updater.restore_update(feed("8.2.1")).unwrap().unwrap();
    update.verify(PAYLOAD).unwrap();
    assert!(matches_filename(&update));
    assert!(update.verify(b"tampered").is_err());
    let wrong = updater.restore_update(feed("8.2.2")).unwrap().unwrap();
    assert!(wrong.verify(PAYLOAD).is_err());
    let mut swapped = update;
    swapped.download_url = feed("8.2.1")["platforms"]["windows-x86_64"]["url"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(!matches_filename(&swapped));
}

#[test]
fn cancellation_and_timeout_never_overlap_requests() {
    tauri::async_runtime::block_on(async {
        let mut f = Flight::default();
        let receiver = f.begin().unwrap();
        assert!(f.begin().is_none());
        f.status.phase = Phase::Downloading;
        f.cancel();
        assert!(f.begin().is_none());
        assert_eq!(
            bounded(
                receiver,
                Duration::from_secs(5),
                std::future::pending::<()>()
            )
            .await,
            Err(Phase::Cancelled)
        );
        let (_send, receiver) = oneshot::channel();
        assert_eq!(
            bounded(receiver, Duration::ZERO, std::future::pending::<()>()).await,
            Err(Phase::Offline)
        );
    })
}

// One response per endpoint. Only the mock application accepts loopback HTTP.
fn serve_once(body: Vec<u8>, path: &str) -> String {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/{path}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        for line in BufReader::new(&stream).lines() {
            if line.unwrap().is_empty() {
                break;
            }
        }
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .unwrap();
        stream.write_all(&body).unwrap();
    });
    url
}

#[test]
fn isolated_update_download_and_equal_version_check() {
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.package_info_mut().version = Version::new(8, 2, 0);
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"dangerousInsecureTransportProtocol":true,"requireSignedVersion":true,"pubkey":PUBLIC}),
    );
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let check = |version: &str| {
        let endpoint = serve_once(serde_json::to_vec(&feed(version)).unwrap(), "latest.json");
        app.updater_builder()
            .target(LINUX)
            .executable_path("runtime-path/app")
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .endpoints(vec![endpoint.parse().unwrap()])
            .unwrap()
            .build()
            .unwrap()
    };
    tauri::async_runtime::block_on(async {
        let mut update = check("8.2.1").check().await.unwrap().unwrap();
        assert!(allowed(
            &update.raw_json,
            &app.package_info().version,
            LINUX
        ));
        // Keep the production URL contract above, then redirect only the test bytes.
        let name = "SomethingToTellEngine-8.2.1-linux.AppImage";
        update.download_url = serve_once(PAYLOAD.to_vec(), name).parse().unwrap();
        assert_eq!(update.download(|_, _| {}, || {}).await.unwrap(), PAYLOAD);
        assert!(matches_filename(&update));
        update.download_url = serve_once(b"tampered".to_vec(), name).parse().unwrap();
        assert!(update.download(|_, _| {}, || {}).await.is_err());
        assert!(check("8.2.0").check().await.unwrap().is_none());
    });
}
