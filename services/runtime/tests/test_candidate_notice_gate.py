"""Ordinary builds upload diagnostics only; tagged drafts have separate gates."""
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).parents[3]


@pytest.mark.parametrize("platform", ["windows", "macos", "linux"])
def test_native_verification_can_upload_only_explicit_diagnostic_files(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    steps = workflow["jobs"][f"{platform}-candidate"]["steps"]
    assert set(workflow["on"]) == {"pull_request", "workflow_dispatch"}
    assert workflow["permissions"] == {"contents": "read"}
    uploads = [step for step in steps if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()"]
    assert len(uploads) == 1
    assert uploads[0]["if"] == "always()"
    # Closed allowlist: neither an output directory nor a wildcard can hide a binary.
    allowed = {
        "frozen.xml", "runtime-manifest.json", "source-manifest.json",
        "input-runtime-manifest.json", "staged-runtime-manifest.json",
        "package-verification.json", "package-SHA256SUMS", "appimage-ldd.txt", "deb-ldd.txt",
        "runtime-notice-evidence.json",
        "runtime-native-provenance.json",
        "runtime-build-notices.json",
    }
    if platform == "linux":
        allowed.add("appimage-library-packages.txt")
    paths = uploads[0]["with"]["path"].splitlines()
    assert paths
    for path in paths:
        assert path.startswith("${{ runner.temp }}/")
        assert path.removeprefix("${{ runner.temp }}/") in allowed
    assert "${{ runner.temp }}/runtime-manifest.json" in paths
    assert "${{ runner.temp }}/package-verification.json" in paths
    assert "pull_request_target" not in workflow["on"]
    assert "release" not in workflow["on"] and "push" not in workflow["on"]
    assert workflow["concurrency"]["cancel-in-progress"] == "${{ github.event_name != 'workflow_dispatch' || inputs.draft_release_id == '' }}"


@pytest.mark.parametrize("platform", ["windows", "macos", "linux"])
def test_native_jobs_collect_only_raw_verified_notice_evidence(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    steps = workflow["jobs"][f"{platform}-candidate"]["steps"]
    script = "\n".join(step.get("run", "") for step in steps)
    package_command = "tauri.js build" if platform == "windows" else "tauri build"
    assert script.index("tools/desktop-runtime-resources.mjs") < script.index("scripts.runtime_notice_evidence") < script.index(package_command)
    assert "uv run --group build python -m services.runtime.scripts.runtime_notice_evidence" in script
    if platform == "windows":
        assert "$built.candidate $built.manifest" in script
        assert "throw 'runtime notice evidence failed'" in script
    else:
        assert '\"$raw\" \"$(dirname \"$raw\")/manifest.json\"' in script
    upload = next(step for step in steps if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()")
    assert "${{ runner.temp }}/runtime-notice-evidence.json" in upload["with"]["path"].splitlines()


@pytest.mark.parametrize("platform", ["windows", "macos", "linux"])
def test_native_attribution_uses_raw_candidate_before_packaging_and_uploads_only_json(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    steps = workflow["jobs"][f"{platform}-candidate"]["steps"]
    script = "\n".join(step.get("run", "") for step in steps)
    package_command = "tauri.js build" if platform == "windows" else "tauri build"
    assert script.index("scripts.runtime_notice_evidence") < script.index("scripts.runtime_native_provenance") < script.index(package_command)
    command = next(line for line in script.splitlines() if "scripts.runtime_native_provenance" in line)
    assert "uv run --group build python -m" in command
    if platform == "windows":
        assert "$built.candidate $built.manifest" in command
        assert "--collection-toc $built.collection_toc" in command
        assert "throw 'runtime native provenance failed'" in script
    else:
        assert '\"$raw\" \"$(dirname \"$raw\")/manifest.json\"' in command
        assert '--collection-toc "$toc"' in command
        assert ".collection_toc'" in script
    upload = next(step for step in steps if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()")
    assert "${{ runner.temp }}/runtime-native-provenance.json" in upload["with"]["path"].splitlines()


@pytest.mark.parametrize("platform", ["windows", "macos", "linux"])
def test_interpreter_freezer_notice_inputs_are_collected_before_packaging(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    steps = workflow["jobs"][f"{platform}-candidate"]["steps"]
    script = "\n".join(step.get("run", "") for step in steps)
    command = next(line for line in script.splitlines() if "scripts.runtime_build_notices" in line)
    package = "tauri.js build" if platform == "windows" else "tauri build"
    assert script.index("scripts.runtime_native_provenance") < script.index("scripts.runtime_build_notices") < script.index(package)
    if platform == "windows":
        assert "$built.candidate $built.manifest" in command
        assert "throw 'runtime build notices failed'" in script
    else:
        assert '\"$raw\" \"$(dirname \"$raw\")/manifest.json\"' in command
    upload = next(step for step in steps if step.get("uses") == "actions/upload-artifact@v4" and step.get("if") == "always()")
    assert "${{ runner.temp }}/runtime-build-notices.json" in upload["with"]["path"].splitlines()
