"""Manual Windows candidate definition, not evidence of a Windows build/run."""
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).parents[3]


def candidate():
    return yaml.load((ROOT / ".github/workflows/windows-candidate.yml").read_text(), Loader=yaml.BaseLoader)


def commands():
    return "\n".join(step.get("run", "") for step in candidate()["jobs"]["windows-candidate"]["steps"])


def test_candidate_is_manual_native_x64_and_cannot_publish_release():
    workflow = candidate()
    assert set(workflow["on"]) == {"pull_request", "workflow_dispatch"}
    assert workflow["permissions"] == {"contents": "read"}
    job = workflow["jobs"]["windows-candidate"]
    assert job["runs-on"] == "windows-2025"
    assert job["defaults"]["run"]["shell"] == "pwsh"
    assert "OSArchitecture -ne 'X64'" in commands()
    assert "secrets." not in str(job.get("env", {}))
    for step in job["steps"]:
        if "secrets." in str(step) and "TAURI_SIGNING_PRIVATE_KEY" not in step.get("env", {}):
            assert step["if"] == "github.event_name == 'workflow_dispatch' && inputs.draft_release_id != ''"
            assert set(step["env"]) == {"STT_WINDOWS_PFX_BASE64", "STT_WINDOWS_PFX_PASSWORD"}
            assert "preview_signing.py windows-installer windows" in step["run"]
    assert "continue-on-error" not in str(workflow)
    assert "gh release" not in commands() and "tauri-action" not in str(workflow)


def test_candidate_builds_verified_runtime_before_probes_and_nsis():
    script = commands()
    sequence = ["--frozen-lockfile", "--group build --locked", "scripts.build_desktop_runtime",
                "tools/desktop-runtime-resources.mjs", "--self-check", "test_desktop_lifecycle.py",
                "tauri icon", "real_frozen_child_handshake -- --ignored --exact", "tauri.js build --bundles nsis"]
    positions = [script.index(value) for value in sequence]
    assert positions == sorted(positions)
    assert "no-developer-tools" in script and "finally { $env:PATH = $previousPath }" in script
    assert "check-ci-test-report.py" in script and "--no-skips" in script
    assert "cargo test --locked" in script
    assert "--config $env:STT_RUNTIME_STAGE -- --locked" in script
    assert script.count("ConvertFrom-Json") >= 3
    config = json.loads((ROOT / "apps/desktop/src-tauri/tauri.conf.json").read_text())
    assert config["bundle"]["windows"]["webviewInstallMode"] == {"type": "downloadBootstrapper", "silent": True}
    assert ".bundle.windows = (Get-Content -Raw apps/desktop/src-tauri/tauri.conf.json" in script
    assert "icon.ico" in script
    assert "perf:baseline" not in script and "benchmark_storage" not in script


def test_verification_preserves_provenance_and_hash_without_uploading_installer():
    script = commands()
    for value in ["runtime-manifest.json", "source-manifest.json", "source_commit = $env:GITHUB_SHA",
                  "runner_image = $env:ImageVersion", "windows_11_acceptance = 'pending'", "signed = $false"]:
        assert value in script
    assert "Get-FileHash $installers[0].FullName -Algorithm SHA256" in script
    assert "$installers.Count -ne 1" in script
    uploads = [step for step in candidate()["jobs"]["windows-candidate"]["steps"] if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()"]
    assert len(uploads) == 1
    assert "dist/windows-candidate" not in uploads[0]["with"]["path"]
    assert "${{ runner.temp }}/package-verification.json" in uploads[0]["with"]["path"]
    for value in (".bundle.windows.webviewInstallMode", "$webview.type -cne 'downloadBootstrapper'",
                  "$webview.silent -ne $true", "webview_install_mode = $webview.type"):
        assert value in script
    assert "MicrosoftEdgeWebView2RuntimeInstallerX64.exe" not in script
    assert "webview2_installer =" not in script


def test_native_tests_receive_temporary_icon_before_compilation_without_source_overwrites():
    script = commands()
    assert script.index("tauri icon") < script.index("cargo test --locked")
    assert "$icons = Join-Path $env:RUNNER_TEMP 'desktop-icons'" in script
    assert '"STT_WINDOWS_ICON=$(Join-Path $icons' in script
    assert "$env:TAURI_CONFIG = @{ bundle = @{ icon = @($env:STT_WINDOWS_ICON) } }" in script
    assert "finally { $env:TAURI_CONFIG = $previousConfig }" in script
    assert "--output src-tauri/icons" not in script


def test_nsis_invokes_node_directly_to_preserve_cargo_separator_on_windows():
    steps = candidate()["jobs"]["windows-candidate"]["steps"]
    package = next(step for step in steps if step.get("name") == "Package NSIS with verified resources")
    assert package["working-directory"] == "apps/desktop"
    assert "node node_modules/@tauri-apps/cli/tauri.js build --bundles nsis" in package["run"]
    assert "--config $env:STT_RUNTIME_STAGE -- --locked" in package["run"]
    assert "pnpm" not in package["run"].splitlines()[1]


def test_native_prerequisite_matrix_runs_with_real_nsis_before_delivery():
    script = commands()
    assert ".bundle.windows.nsis.installerHooks = (Resolve-Path apps/desktop/src-tauri/windows/prerequisites.nsh).Path" in script
    assert "test-windows-prerequisites.ps1 -Compiler (Join-Path $env:LOCALAPPDATA 'tauri/NSIS/makensis.exe')" in script
    assert script.index("tauri.js build --bundles nsis") < script.index("test-windows-prerequisites.ps1")
    assert script.index("test-windows-prerequisites.ps1") < script.index("preview_signing.py windows-installer")
    assert "vc_runtime = 'external-user-installed-x64'" in script
    tests = (ROOT / "tools/test-windows-prerequisites.ps1").read_text()
    for case in ("@('system', 0)", "@('current', 0)", "@('old', 1603)", "@('partial', 1603)", "@('missing', 1603)"):
        assert case in tests
    for value in ("-INPUTCHARSET UTF8", "'/S'", "WaitForExit(30000)", "finally", "Remove-Item -LiteralPath $temporary"):
        assert value in tests
    assert "Start-Process -FilePath $output" in tests
    assert "Invoke-WebRequest" not in tests and "Start-Process 'https" not in tests
    assert "@('terms-declined', 1603)" in tests and "@('terms-accepted', 0)" in tests
    assert "'/ACCEPTWEBVIEW2TERMS=1'" in tests
