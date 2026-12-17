"""Linux job contracts do not claim real Ubuntu or SteamOS acceptance."""
from pathlib import Path
import hashlib
import json
import os
import shlex
import subprocess
import sys

import pytest
import yaml

ROOT = Path(__file__).parents[3]


def definition():
    workflow = yaml.load((ROOT / ".github/workflows/linux-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    assert set(workflow["on"]) == {"pull_request", "workflow_dispatch"}
    assert workflow["permissions"] == {"contents": "read"}
    # The only exception is checked against the exact stable-tag guard in test_preview_signing.
    assert "secrets." not in str(workflow["jobs"]["linux-candidate"]).replace("secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "").replace("secrets.TAURI_SIGNING_PRIVATE_KEY", "")
    assert "continue-on-error" not in str(workflow)
    return workflow["jobs"]["linux-candidate"]


def commands():
    return "\n".join(step.get("run", "") for step in definition()["steps"])


def test_native_locked_linux_build_includes_real_prerequisites_and_probes():
    assert definition()["runs-on"] == "ubuntu-24.04"
    script = commands()
    for value in ['test "$(uname -m)" = x86_64', "getconf GNU_LIBC_VERSION", "libwebkit2gtk-4.1-dev", "libfuse2t64",
                  "--frozen-lockfile", "--group build --locked", "--no-skips", "real_frozen_child_handshake -- --ignored --exact",
                  'tauri build --verbose --bundles appimage deb --config "$STT_RUNTIME_CONFIGURATION" -- --locked']:
        assert value in script
    assert script.index("scripts.build_desktop_runtime") < script.index("desktop-runtime-resources.mjs") < script.index("tauri build")
    assert "perf:baseline" not in script and "benchmark_storage" not in script


def test_both_extracted_candidates_must_match_original_staged_bytes_and_execute():
    script = commands()
    for value in ["--appimage-extract", "dpkg-deb --extract", 'test "${#runtimes[@]}" = 1', 'test -x "$runtime"',
                  'verifyCandidate(process.argv[1]', 'ldd "$runtime"', "grep -q 'not found'", 'env PATH=/nonexistent "$runtime" --self-check',
                  'probe appimage "$RUNNER_TEMP/appimage-extracted/squashfs-root"', 'probe deb "$RUNNER_TEMP/deb-extracted"']:
        assert value in script
    assert script.index("probe deb") < script.index('sha256sum "$image" "$package"')
    assert 'ubuntu_installed_acceptance:"pending",steamos_acceptance:"pending"' in script
    assert "gh release" not in script and "steamcmd" not in script
    uploads = [step for step in definition()["steps"] if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()"]
    assert len(uploads) == 1
    assert "dist/linux-candidate" not in uploads[0]["with"]["path"]
    assert "${{ runner.temp }}/package-SHA256SUMS" in uploads[0]["with"]["path"]


def test_packaging_discovers_manifest_library_directories_without_changing_probes(tmp_path):
    script = commands()
    line = next(line.strip() for line in script.splitlines() if "library_path=$(uv run python -c " in line)
    # Execute the actual workflow expression, not a duplicate path implementation.
    program = shlex.split(line.removeprefix("library_path=$(uv run python -c "))[0]
    root = tmp_path / "runtime with spaces"
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps({"files": [
        {"path": "_internal/libssl-hashed.so.3"},
        {"path": "_internal/wheel.libs/libcrypto-hashed.so.3"},
        {"path": "_internal/wheel.libs/libother.so"},
        {"path": "_internal/module/extension.so"},
        {"path": "_internal/metadata/notice.txt"},
    ]}))
    result = subprocess.run([sys.executable, "-c", program, str(root), str(manifest)],
                            check=True, capture_output=True, text=True)
    assert result.stdout.strip().split(":") == sorted([
        str(root / "_internal"), str(root / "_internal/wheel.libs"), str(root / "_internal/module"),
    ])
    assert 'test -n "$library_path"' in script
    assert 'LD_LIBRARY_PATH="$library_path${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" pnpm' in script
    assert "LD_LIBRARY_PATH" not in definition().get("env", {})
    assert script.count("LD_LIBRARY_PATH=") == 1


def test_finalized_image_is_repacked_before_unchanged_extracted_integrity_probes():
    script = commands()
    for value in ["node --test tools/linux-runtime-finalizer.test.mjs", "node tools/linux-runtime-finalizer.mjs",
                  'test "${#appdirs[@]}" = 1', 'LDAI_RUNTIME_FILE="$appimage_runtime" LDAI_OUTPUT="$output" ARCH=x86_64 "$plugin" --appdir "$appdir"',
                  'image="$STT_VERIFIED_APPIMAGE"', '"$image" --appimage-extract']:
        assert value in script
    assert script.index("tauri build") < script.index("node tools/linux-runtime-finalizer.mjs")
    assert script.index("node tools/linux-runtime-finalizer.mjs") < script.index('probe appimage')
    assert script.index('probe appimage') < script.index('sha256sum "$image" "$package"')


@pytest.mark.parametrize("corrupt", [False, True])
def test_appimage_runtime_pin_is_verified_before_plugin_execution(tmp_path, corrupt):
    script = commands()
    digest = "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46"
    assert script.count(digest) == 1
    assert "fedfad51acc2860b2916a1eef32ba4a500ff31ef" in script
    start = script.index('plugin="${XDG_CACHE_HOME:')
    end = script.index('test -s "$output"', start)
    acquisition = script[start:end]
    assert "--proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 --max-time 120" in acquisition
    assert "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64" in acquisition
    assert acquisition.index("sha256sum -c") < acquisition.index('LDAI_RUNTIME_FILE=')
    # Substitute only the pinned digest, so the real workflow shell verifies owned fixture bytes.
    expected = b"owned AppImage runtime fixture\n"
    fixture = tmp_path / "download"
    fixture.write_bytes(expected + (b"corrupted" if corrupt else b""))
    tools = tmp_path / "bin"
    tools.mkdir()
    curl = tools / "curl"
    curl.write_text('#!/bin/sh\nfor last; do :; done\ncp "$FIXTURE" "$last"\n')
    curl.chmod(0o755)
    cache = tmp_path / "test cache"
    plugin = cache / "tauri/linuxdeploy-plugin-appimage-x86_64/linuxdeploy-plugin-appimage.AppImage"
    plugin.parent.mkdir(parents=True)
    plugin.write_text('#!/bin/sh\ntest "$LDAI_RUNTIME_FILE" = "$RUNNER_TEMP/appimage-runtime-x86_64" || exit 3\nprintf invoked > "$MARKER"\n')
    plugin.chmod(0o755)
    marker = tmp_path / "invoked"
    result = subprocess.run(["bash", "-e", "-c", acquisition.replace(digest, hashlib.sha256(expected).hexdigest())],
                            capture_output=True, text=True, env={**os.environ, "PATH": f"{tools}:{os.environ['PATH']}",
                            "RUNNER_TEMP": str(tmp_path), "FIXTURE": str(fixture), "MARKER": str(marker),
                            "XDG_CACHE_HOME": str(cache), "appdir": str(tmp_path)})
    assert (result.returncode == 0) is not corrupt, result.stderr
    assert marker.exists() is not corrupt


def library_listing_script():
    steps = definition()["steps"]
    index = next(i for i, step in enumerate(steps)
                 if step.get("name") == "List packaged AppImage libraries and candidate distro packages")
    assert steps[index - 1]["name"] == "Verify both extracted payloads before artifact collection"
    assert steps[index + 1]["name"] == "Collect reviewed tagged-draft packages"
    assert steps[index + 1]["if"] == "github.event_name == 'workflow_dispatch' && inputs.draft_release_id != ''"
    packages, evidence = [step for step in steps[index + 2:]
                          if step.get("uses") == "actions/upload-artifact@v4"]
    assert packages["if"] == steps[index + 1]["if"]
    assert evidence["if"] == "always()"
    assert steps[index]["env"] == {"LC_ALL": "C"}
    assert "${{ runner.temp }}/appimage-library-packages.txt" in evidence["with"]["path"].splitlines()
    script = steps[index]["run"]
    assert "${source:Package}" in script and "${source:Version}" in script
    return script


@pytest.fixture
def library_listing_case(tmp_path):
    """Run the actual workflow shell against files and a controlled package DB API."""
    root = tmp_path / "appimage-extracted/squashfs-root"
    root.mkdir(parents=True)
    tools = tmp_path / "tools"
    tools.mkdir()
    query = tools / "dpkg-query"
    query.write_text("""#!/bin/sh
if [ "$1" = --search ]; then
    [ "$DPKG_TEST_FAILURE" != search ] || exit 2
    case "$2" in
        '*/libsame.so.1') printf 'pkg-a:amd64, pkg-b: /usr/lib/libsame.so.1\\npkg-c: /other/libsame.so.1\\n' ;;
        '*/lib spaced.so') printf 'pkg-space: /usr/lib/lib spaced.so\\n' ;;
        '*/libreadline.so.8') printf 'diversion by libreadline8t64 from: /usr/lib/libreadline.so.8\\nlibreadline8t64:amd64: /usr/lib/libreadline.so.8\\ndiversion by libreadline8t64 to: /usr/lib/libreadline.so.8.usr-is-merged\\n' ;;
        '*/liblocal.so') printf 'local diversion from: /usr/lib/liblocal.so\\nlocal diversion to: /usr/lib/liblocal-old.so\\n' ;;
        '*/liborphan.so') printf 'diversion by unused-pkg from: /usr/lib/liborphan.so\\n' ;;
        *) exit 1 ;;
    esac
elif [ "$1" = --show ]; then
    [ "$DPKG_TEST_FAILURE" != show ] || exit 2
    shift 2
    for owner do printf '  candidate-package: %s\\t1.2\\tsource-pkg\\t1.2-src\\n' "$owner"; done
else
    exit 2
fi
""")
    query.chmod(0o755)
    return root, {"RUNNER_TEMP": str(tmp_path), "LC_ALL": "C",
                  "PATH": str(tools) + os.pathsep + os.environ["PATH"], "DPKG_TEST_FAILURE": ""}


def run_library_listing(case):
    root, env = case
    return subprocess.run(["bash", "-e", "-o", "pipefail", "-c", library_listing_script()],
                          env=env, capture_output=True, text=True)


def test_packaged_library_listing_preserves_spaces_ambiguity_and_unknowns(library_listing_case):
    root, env = library_listing_case
    libs = root / "usr/lib"
    libs.mkdir(parents=True)
    for name in ("libsame.so.1", "lib spaced.so", "libunknown.so.2", "notice.txt"):
        (libs / name).write_bytes(b"unchanged fixture")
    (libs / "libalias.so").symlink_to("libsame.so.1")
    before = {item.name: item.read_bytes() for item in libs.iterdir()}
    result = run_library_listing(library_listing_case)
    assert result.returncode == 0, result.stderr
    report = (Path(env["RUNNER_TEMP"]) / "appimage-library-packages.txt").read_text()
    assert 'library_entries: 4' in report and "notice.txt" not in report
    assert "lib\\ spaced.so" in report and "libalias.so" in report
    assert "pkg-a:amd64\t1.2\tsource-pkg\t1.2-src" in report
    assert "pkg-b\t" in report and "pkg-c\t" in report and "pkg-space\t" in report
    assert report.count("candidate-package: unknown") == 2
    assert "by basename only" in report and "Not source verification" in report
    assert str(root) not in report and ": /usr/lib/libsame" not in report
    assert all(line.startswith("library: ./") for line in report.splitlines() if line.startswith("library:"))
    assert before == {item.name: item.read_bytes() for item in libs.iterdir()}
    assert (libs / "libalias.so").is_symlink()


def test_empty_packaged_library_listing_is_explicit(library_listing_case):
    _, env = library_listing_case
    result = run_library_listing(library_listing_case)
    assert result.returncode == 0, result.stderr
    assert "library_entries: 0" in (Path(env["RUNNER_TEMP"]) / "appimage-library-packages.txt").read_text()


@pytest.mark.parametrize("name,package", [
    ("libreadline.so.8", "libreadline8t64:amd64"),
    ("liblocal.so", "unknown"),
    ("liborphan.so", "unknown"),
])
def test_library_listing_distinguishes_diversions_from_owners(library_listing_case, name, package):
    root, env = library_listing_case
    (root / name).write_bytes(b"fixture")
    result = run_library_listing(library_listing_case)
    assert result.returncode == 0, result.stderr
    report = (Path(env["RUNNER_TEMP"]) / "appimage-library-packages.txt").read_text()
    assert f"candidate-package: {package}" in report and "library_entries: 1" in report
    assert "diversion" not in report and "/usr/lib/" not in report


@pytest.mark.parametrize("failure", ["search", "show"])
def test_packaged_library_listing_does_not_hide_package_tool_errors(library_listing_case, failure):
    root, env = library_listing_case
    (root / "libsame.so.1").write_bytes(b"fixture")
    env["DPKG_TEST_FAILURE"] = failure
    assert run_library_listing(library_listing_case).returncode != 0
